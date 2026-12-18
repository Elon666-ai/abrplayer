const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

function loadAbr() {
  const context = vm.createContext({
    document: { cookie: '', addEventListener() {}, getElementById: () => null },
    window: { location: { search: '?env=test' }, addEventListener() {} },
    URL,
    URLSearchParams,
    performance: {},
    console: { log() {}, warn() {} },
    $: () => ({ on() {}, html() {} })
  });
  for (const script of ['utils.js', 'abrplayer.js', 'main.js']) {
    const file = join(__dirname, '../abrplayer/js/v3', script);
    vm.runInContext(readFileSync(file, 'utf8'), context, { filename: file });
  }
  const run = code => vm.runInContext(code, context);
  run(`
    setSiteName('demo1-fwv');
    const standard = 'webrtc://video.example/live/demo1-fwv_standard';
    const original = 'webrtc://video.example/live/demo1-fwv';
    window.__abrLevelUrls = {
      standard,
      high: original + '?txTime=1&txSecret=high',
      original: original + '?txTime=2&txSecret=original'
    };
    ABRState.currentStream = 'demo1-fwv_standard';
    currentWebrtcUrl = standard;
    const attached = [];
    detectHevcCapability = async () => false;
    exitLocalAudioOnlyMode = () => {};
    freezeLastFrame = () => {};
    setVideoPlaybackVisible = () => {};
    attachPlayer = options => attached.push(options);
  `);
  return run;
}

function useMediaStats(run) {
  run(`
    autoSelectActive = true;
    const createPlayer = () => ({ on() {}, paused: () => false, videoWidth: () => 1280, videoHeight: () => 720 });
    tcplayer = createPlayer();
    attachPlayer = options => {
      attached.push(options);
      tcplayer = createPlayer();
      ABRState.isSwitching = false;
    };
    let clock = Date.now();
    Date.now = () => clock;
    performance.now = () => clock;
    let frames = 0;
    let arrivals = 0;
    let playout = 0;
    let delayTotal = 0;
    let pairId = 'pair-a';
    let protocol = 'tcp';
    let stats;
    const peer = { getStats: async () => stats };
    getTencentPlaybackPeer = () => peer;
    let lostPackets = 0;
    let audioSamples = 0;
    async function feed(seconds, fps = 30, delay = 0.1, lostPerSecond = 0, audioPlaying = true) {
      for (let i = 0; i < seconds; i++) {
        clock += 1000;
        frames += fps;
        arrivals += 30;
        playout += fps;
        delayTotal += delay * fps;
        lostPackets += lostPerSecond;
        if (audioPlaying) audioSamples += 48000;
        stats = new Map([
          ['v', { id: 'v', type: 'inbound-rtp', kind: 'video', timestamp: clock,
            framesDecoded: frames, framesReceived: arrivals, jitterBufferEmittedCount: playout,
            jitterBufferDelay: delayTotal, packetsReceived: arrivals, packetsLost: lostPackets }],
          ['a', { id: 'a', type: 'inbound-rtp', kind: 'audio', timestamp: clock,
            jitterBufferEmittedCount: audioSamples }],
          [pairId, { id: pairId, type: 'candidate-pair', state: 'succeeded', selected: true,
            remoteCandidateId: 'candidate', currentRoundTripTime: 0.02 }],
          ['candidate', { protocol }],
        ]);
        await onPlayStats({}, tcplayer);
      }
    }
  `);
}

test('Tencent Auto always requests 1080p at startup, including with an old quality cookie', () => {
  const run = loadAbr();
  for (const previous of ['', 'economic', 'bottom', 'standard', 'high', 'original']) {
    run(`document.cookie = 'phil_abr_restart_quality=${previous}'`);
    assert.equal(run('pickInitialAutoStream()'), 'demo1-fwv_high');
  }
});

test('Tencent Auto falls back to 720p when 1080p is unavailable', () => {
  const run = loadAbr();
  run("setStreamLadder('demo1-fwv', { original: 'demo1-fwv', standard: 'demo1-fwv_standard' })");
  assert.equal(run('pickInitialAutoStream()'), 'demo1-fwv_standard');
  run("setStreamLadder('demo1-fwv', { original: 'demo1-fwv' })");
  assert.equal(run('pickInitialAutoStream()'), null);
});

test('an automatic upgrade uses the backend URL when its stream name differs from the logical rung', async () => {
  const run = loadAbr();
  await run("safeSwitchToStream('demo1-fwv_high', 'upgrade')");
  assert.equal(run('ABRState.currentStream'), 'demo1-fwv_high');
  assert.equal(run('attached[0].source'), run('window.__abrLevelUrls.high'));
  assert.equal(run('describePlaybackStream(1080, 1920).source'), 'demo1-fwv');
  assert.equal(run('getNextQualityStreamName(getCurrentStreamIndex())'), null);

  await run("safeSwitchToStream('demo1-fwv', 'upgrade')");
  assert.equal(run('attached.length'), 1);
  await run("safeSwitchToStream('demo1-fwv_high', 'resume')");
  assert.equal(run('attached.length'), 2);
});

test('healthy WebRTC playback tries the next distinct source and confirms it on its own stats', async () => {
  const run = loadAbr();
  useMediaStats(run);
  run("window.__abrLevelUrls.high = standard + '?txTime=1&txSecret=high'");
  await run('feed(28)');
  assert.equal(run('attached.length'), 0);
  await run('feed(1)');
  assert.equal(run('attached.length'), 0);
  await run('feed(90)');
  assert.equal(run('attached.length'), 0);
  await run('feed(10)');
  await new Promise(setImmediate);
  assert.equal(run('attached[0].source'), run('window.__abrLevelUrls.original'));
});

test('1080p to 1440p stays blocked when the 120-second average is below 28 FPS', async () => {
  const run = loadAbr();
  useMediaStats(run);
  run("window.__abrLevelUrls.high = standard + '?txTime=1&txSecret=high'");
  await run('feed(29)');
  await run('feed(119, 27)');
  await run('feed(3, 27)');
  assert.equal(run('attached.length'), 0);
});

test('the Tencent startup window holds the initial rung until 60 seconds have passed', async () => {
  const run = loadAbr();
  useMediaStats(run);
  run(`
    window.__abrLevelUrls.economic = 'webrtc://video.example/live/demo1-fwv_economic';
    ABRState.startupObservationUntil = clock + CONFIG.MEDIA_STARTUP_OBSERVATION_MS;
  `);
  await run('feed(59, 18)');
  assert.equal(run("downgradeForHeavyLag(6000, 'buffering')"), false);
  await run('feed(3, 18)');
  assert.equal(run('attached.length'), 0);
  await run('feed(1, 18)');
  await new Promise(setImmediate);
  assert.equal(run('ABRState.currentStream'), 'demo1-fwv_economic');
});

test('persistent TCP playback degradation with zero RTP loss drops one rung', async () => {
  const run = loadAbr();
  useMediaStats(run);
  run('ABRState.currentStream = "demo1-fwv"; currentWebrtcUrl = window.__abrLevelUrls.original');
  // Give 1080p a distinct source from 1440p.
  run('window.__abrLevelUrls.high = "webrtc://video.example/live/demo1-fwv_high"');
  await run('feed(7);');
  await run('feed(2, 18, 0.35)');
  assert.equal(run('attached.length'), 0);
  await run('feed(1, 18, 0.35)');
  await new Promise(setImmediate);
  assert.equal(run('ABRState.currentStream'), 'demo1-fwv_high');
});

test('a TCP upgrade can stabilize at a higher buffer delay when the FPS stays healthy', async () => {
  const run = loadAbr();
  useMediaStats(run);
  await run('feed(29)');
  await new Promise(setImmediate);
  await run('feed(7);');
  await run('feed(15, 31, 0.475)');
  assert.equal(run('attached.length'), 1);
  assert.equal(run('ABRState.currentStream'), 'demo1-fwv_high');
  assert.equal(run('ABRState.lastUpgradeFromStream'), null);
});

test('a degraded upgrade returns to exactly the previous rung and backs off', async () => {
  const run = loadAbr();
  useMediaStats(run);
  await run('feed(29)');
  await new Promise(setImmediate);
  await run('feed(7, 18)');
  await new Promise(setImmediate);
  assert.equal(run('attached.length'), 2);
  assert.equal(run('attached[1].source'), run('standard'));
  assert.equal(run('ABRState.lastUpgradeFromStream'), null);
  assert.equal(run('ABRState.upgradeBackoffUntil - clock'), 90000);
  await run('feed(40)');
  assert.equal(run('attached.length'), 2);
});

test('rebuilding the same rung after a tab resume continues an unconfirmed trial', async () => {
  const run = loadAbr();
  useMediaStats(run);
  await run('feed(29)');
  await new Promise(setImmediate);
  await run("safeSwitchToStream(ABRState.currentStream, 'resume')");
  assert.equal(run('ABRState.lastUpgradeFromStream'), 'demo1-fwv_standard');
  await run('feed(19)');
  assert.equal(run('ABRState.lastUpgradeFromStream'), null);
});

test('UDP loss blocks a trial while playback still meets the FPS target', async () => {
  const run = loadAbr();
  useMediaStats(run);
  await run('protocol = "udp"; feed(35, 30, 0.1, 2)');
  assert.equal(run('attached.length'), 0);
  await run('feed(25)');
  await new Promise(setImmediate);
  assert.equal(run('attached.length'), 1);
});

test('audio-only needs active audio before it attempts to restore video', async () => {
  const run = loadAbr();
  useMediaStats(run);
  run(`
    ABRState.currentStream = 'demo1-fwv_audio';
    window.__abrLevelUrls.economic = 'webrtc://video.example/live/demo1-fwv_economic';
    protocol = 'udp';
  `);
  await run('feed(35, 0, 0.1, 0, false)');
  assert.equal(run('attached.length'), 0);
  await run('feed(25, 0)');
  await new Promise(setImmediate);
  assert.equal(run('attached[0].source'), run('window.__abrLevelUrls.economic'));
});

test('manual playback and hidden tabs stay put, and ICE changes restart the healthy window', async () => {
  const run = loadAbr();
  useMediaStats(run);
  await run('autoSelectActive = false; feed(35)');
  await run('autoSelectActive = true; document.hidden = true; document.visibilityState = "hidden"; feed(35)');
  assert.equal(run('attached.length'), 0);
  await run('document.hidden = false; document.visibilityState = "visible"; feed(25)');
  await run('pairId = "pair-b"; protocol = "udp"; feed(28)');
  assert.equal(run('attached.length'), 0);
  await run('feed(1)');
  await new Promise(setImmediate);
  assert.equal(run('attached.length'), 1);
});

test('routes that use different non-signature URL parameters are separate sources', () => {
  const run = loadAbr();
  run(`
    ABRState.currentStream = 'demo1-fwv_high';
    currentWebrtcUrl = window.__abrLevelUrls.high + '&codec=h264';
    window.__abrLevelUrls.original += '&codec=hevc';
  `);
  assert.equal(run('getNextQualityStreamName(getCurrentStreamIndex())'), 'demo1-fwv');
});

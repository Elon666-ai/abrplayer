const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const high = 'webrtc://video.example/live/demo1-fwh_high';
const economic = 'webrtc://video.example/live/demo1-fwh_economic';

test('HTTP-FLV reports current track metadata and ignores callbacks from a torn-down player', async () => {
  const handlers = new Map();
  const stats = [];
  const document = new EventTarget();
  const video = Object.assign(new EventTarget(), {
    videoWidth: 640, videoHeight: 360,
    getVideoPlaybackQuality: () => ({ totalVideoFrames: 100, droppedVideoFrames: 2 }),
    async play() {},
  });
  const window = { mpegts: {
    Events: { MEDIA_INFO: 'media', STATISTICS_INFO: 'stats', ERROR: 'error' },
    getFeatureList: () => ({ mseLivePlayback: true }),
    createPlayer: () => ({ on: (name, handler) => handlers.set(name, handler),
      attachMediaElement() {}, load() {}, destroy() {} }),
  } };
  const script = readFileSync(join(__dirname, '../abrplayer/js/v3/http-stream.js'), 'utf8');
  vm.runInNewContext(script, { window, document, AbortController });
  await window.HttpStreamPlayer.play(video, { url: 'https://edge.example/live.flv', onStats: value => stats.push(value) });
  handlers.get('media')({ hasVideo: true, videoCodec: 'avc1.42c01e', fps: 30,
    hasAudio: true, audioCodec: 'mp4a.40.2', audioSampleRate: 48000, audioChannelCount: 2 });
  assert.equal(stats[0].video.resolution, '640x360');
  assert.equal(stats[0].video.sourceFps, 30);
  assert.equal(stats[0].video.droppedFrames, 2);
  assert.equal(stats[0].audio.sampleRate, '48000 Hz');
  assert.equal(stats[0].audio.channels, 2);

  const staleMediaEvent = handlers.get('media');
  window.HttpStreamPlayer.destroy();
  await window.HttpStreamPlayer.play(video, { url: 'https://edge.example/video-only.flv', onStats: value => stats.push(value) });
  handlers.get('media')({ hasVideo: true, videoCodec: 'avc1.42c01e', hasAudio: false });
  staleMediaEvent({ hasAudio: true, audioCodec: 'stale' });
  assert.equal(stats.length, 2);
  assert.equal(stats[1].audio.status, 'No audio track');
  assert.equal(stats[1].audio.codec, undefined);
});

test('HLS uses native support when available and releases the media URL on stop', async () => {
  const calls = [];
  const video = Object.assign(new EventTarget(), {
    canPlayType: () => 'maybe', play: async () => calls.push('play'), pause: () => calls.push('pause'),
    removeAttribute(name) { delete this[name]; }, load: () => calls.push('load'),
  });
  const window = {};
  const script = readFileSync(join(__dirname, '../abrplayer/js/v3/http-stream.js'), 'utf8');
  vm.runInNewContext(script, { window, document: new EventTarget(), AbortController });
  const url = 'https://edge.example/live.m3u8?txSecret=abc';
  await window.HttpStreamPlayer.play(video, { protocol: 'hls', url });
  assert.equal(video.src, url);
  window.HttpStreamPlayer.destroy();
  assert.equal(video.src, undefined);
  assert.deepEqual(calls, ['play', 'pause', 'load']);
});

function loadPlayer(t) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'] });
  const posts = [];
  const logs = [];
  const players = [];
  const context = vm.createContext({
    document: { cookie: '', visibilityState: 'visible', getElementById: () => null },
    window: { location: { search: '?env=test' } },
    navigator: { userAgent: 'regression-test' },
    console: { log(message) { logs.push(message); }, warn() {}, error() {} },
    Date,
    performance: { now: () => Date.now() },
    AbortController,
    Event,
    EventTarget,
    Blob,
    URL,
    URLSearchParams,
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    TCPlayer: class {
      constructor(_id, config) {
        this.config = config;
        this.events = new Map();
        players.push(this);
      }
      on(name, listener) { this.events.set(name, [...(this.events.get(name) || []), listener]); }
      off(name, listener) {
        this.events.set(name, (this.events.get(name) || []).filter(callback => callback !== listener));
      }
      async emit(name, event) {
        for (const listener of this.events.get(name) || []) await listener(event);
      }
      ready() {}
      paused() { return false; }
      videoWidth() { return 1280; }
      videoHeight() { return 720; }
    },
    async fetch(url, request) {
      posts.push({
        path: new URL(url).pathname,
        keepalive: request.keepalive,
        body: JSON.parse(request.body)
      });
      return { ok: true, status: 200 };
    }
  });
  const run = code => vm.runInContext(code, context);
  for (const script of ['utils.js', 'abrplayer.js']) {
    const file = join(__dirname, '../abrplayer/js/v3', script);
    vm.runInContext(readFileSync(file, 'utf8'), context, { filename: file });
  }
  run(`
    initPlaybackStatContext(new URLSearchParams('gameUserId=007'));
    initPowerMonitor = () => {};
    cleanupPlayerDom = () => {};
    createVideoElementIfMissing = () => null;
    applyCanvasLayout = () => {};
    updateCanvasProfile = () => {};
    applyPlayerAudioSettings = () => {};
    const applyVideoVisibility = setVideoPlaybackVisible;
    setVideoPlaybackVisible = () => {};
    unfreezeLastFrame = () => {};
    shouldStoreFallbackSnapshot = () => false;
    startMonitorLoop = () => {};
  `);
  return {
    run,
    posts,
    logs,
    async attach(source) {
      run(`
        currentWebrtcUrl = ${JSON.stringify(source)};
        ABRState.currentStream = getBareStreamNameFromUrl(currentWebrtcUrl);
        attachPlayer({ source: currentWebrtcUrl });
      `);
      await players.at(-1).emit('play');
      await players.at(-1).emit('playing');
    },
    emit: (type, event) => players.at(-1).emit(type, event),
    tick: milliseconds => t.mock.timers.tick(milliseconds)
  };
}

test('Tencent rebuilds the same rung if packets arrive after foregrounding but few frames make it to the screen', async t => {
  const player = loadPlayer(t);
  await player.attach(high);
  player.tick(20000);
  player.run(`
    autoSelectActive = true;
    let total = 300;
    let dropped = 0;
    const video = { getVideoPlaybackQuality: () => ({ totalVideoFrames: total, droppedVideoFrames: dropped }) };
    getActiveVideoElement = () => video;
    let resumed;
    safeSwitchToStream = (stream, reason) => { resumed = [stream, reason].join(':'); };
    handlePageResume('visibilitychange', 10000);
  `);
  player.tick(1500);
  player.run(`
    tcplayer.__abrLastVideoFrames += 120;
    total += 120;
    dropped += 114;
  `);
  player.tick(10000);
  await new Promise(setImmediate);
  assert.equal(player.run('resumed'), 'demo1-fwh_high:resume');
});

test('Tencent keeps a connected session instead of rebuilding on a slow foreground repaint', async t => {
  const player = loadPlayer(t);
  await player.attach(high);
  player.run(`
    autoSelectActive = true;
    let total = 300;
    const video = { getVideoPlaybackQuality: () => ({ totalVideoFrames: total, droppedVideoFrames: 0 }) };
    getActiveVideoElement = () => video;
    getTencentPlaybackPeer = () => ({ connectionState: 'connected' });
    let rebuilt = false;
    safeSwitchToStream = () => { rebuilt = true; };
    handlePageResume('visibilitychange', 10000);
  `);
  player.tick(1500);
  player.tick(10000);
  await new Promise(setImmediate);
  assert.equal(player.run('rebuilt'), false);
});

test('Tencent keeps the current connection after foregrounding if frames are displayed again', async t => {
  const player = loadPlayer(t);
  await player.attach(high);
  player.tick(20000);
  player.run(`
    autoSelectActive = true;
    let total = 300;
    const video = { getVideoPlaybackQuality: () => ({ totalVideoFrames: total, droppedVideoFrames: 0 }) };
    getActiveVideoElement = () => video;
    let rebuilt = false;
    safeSwitchToStream = () => { rebuilt = true; };
    handlePageResume('visibilitychange', 10000);
  `);
  player.tick(1500);
  player.run('total += 120');
  player.tick(10000);
  await new Promise(setImmediate);
  assert.equal(player.run('rebuilt'), false);
});

test('Tencent ignores stale hidden-page stall time after returning to the foreground', async t => {
  const player = loadPlayer(t);
  await player.attach(high);
  player.run(`
    autoSelectActive = true;
    ABRState.currentStreamHasPlayed = true;
    tcplayer.__abrBufferingSince = Date.now() - 382198;
    tcplayer.__abrLastVideoAt = Date.now() - 382198;
    document.visibilityState = 'hidden';
    recordPageHidden('visibilitychange');
    document.visibilityState = 'visible';
    handlePageResume('visibilitychange', 60000);
  `);
  assert.equal(player.run('tcplayer.__abrBufferingSince'), 0);
  assert.equal(player.run('tcplayer.__abrLastVideoAt'), player.run('Date.now()'));
  assert.equal(player.run('maybeDowngradeForMediaStall()'), false);
  assert.equal(player.run('tcplayer.__abrResumeRecoveryPending'), true);
});

test('Tencent video-only diagnostic negotiates without audio and keeps native presentation', async t => {
  const player = loadPlayer(t);
  await player.attach(high);
  assert.equal(player.run('tcplayer.config.webrtcConfig.receiveAudio'), true);
  player.run('window.location.search = "?env=test&tencentVideoOnly=1";');
  await player.attach(high);
  assert.equal(player.run('tcplayer.config.webrtcConfig.receiveAudio'), false);
  assert.equal(player.run('tcplayer.config.webrtcConfig.receiveVideo'), true);
  assert.equal(player.run('tcplayer.config.sources[0]'), high);
  assert.equal(player.run(`
    const video = { tagName: 'VIDEO', style: {} };
    document.getElementById = () => video;
    let attachedPresentation = false;
    window.WebRtcPresentation = { attach() { attachedPresentation = true; } };
    applyVideoVisibility(true);
    attachedPresentation;
  `), false);
});

test('Tencent ICE filters by quality on startup and reconnect without changing unrelated peers', async t => {
  const player = loadPlayer(t);
  player.run(`
    class Peer {
      async setRemoteDescription(description) { this.answer = description; }
      async addIceCandidate(candidate) { this.candidate = candidate; }
    }
    window.RTCPeerConnection = Peer;
    const connection = { peerConnection: new Peer() };
    const usePeer = () => {
      tcplayer.tech_ = { webrtcProvider: { webrtcPlayer: { webrtcConnection: connection } } };
    };
    const udp = 'candidate:1 1 UDP 9 192.0.2.1 5000 typ host';
    const tcp = 'candidate:2 1 tcp 9 192.0.2.2 5001 typ host tcptype passive';
    const answer = { type: 'answer', sdp: ['v=0', 'a=' + udp, 'a=' + tcp, 'a=end-of-candidates', ''].join('\\r\\n') };
  `);
  await player.attach(high);
  const tcpAnswer = await player.run(`
    usePeer();
    connection.peerConnection.setRemoteDescription(answer).then(() => connection.peerConnection.answer.sdp);
  `);
  assert.match(tcpAnswer, / tcp /);
  assert.doesNotMatch(tcpAnswer, / UDP /);
  assert.match(tcpAnswer, /\r\na=end-of-candidates\r\n$/);
  const reconnectedAnswer = await player.run(`
    connection.peerConnection = new Peer();
    connection.peerConnection.setRemoteDescription(answer).then(() => connection.peerConnection.answer.sdp);
  `);
  assert.equal(reconnectedAnswer, tcpAnswer);
  assert.equal(await player.run(`
    connection.peerConnection.addIceCandidate({ candidate: udp }).then(() => connection.peerConnection.candidate);
  `), undefined);
  assert.equal(await player.run(`
    connection.peerConnection.addIceCandidate({ candidate: tcp }).then(() => connection.peerConnection.candidate.candidate);
  `), 'candidate:2 1 tcp 9 192.0.2.2 5001 typ host tcptype passive');

  await player.attach(high.replace(/_high$/, '_standard'));
  const standardAnswer = await player.run(`
    connection.peerConnection = new Peer();
    usePeer();
    connection.peerConnection.setRemoteDescription(answer).then(() => connection.peerConnection.answer.sdp);
  `);
  assert.match(standardAnswer, / tcp /);
  assert.doesNotMatch(standardAnswer, / UDP /);

  await player.attach(economic);
  const udpAnswer = await player.run(`
    connection.peerConnection = new Peer();
    usePeer();
    connection.peerConnection.setRemoteDescription(answer).then(() => connection.peerConnection.answer.sdp);
  `);
  assert.match(udpAnswer, / UDP /);
  assert.doesNotMatch(udpAnswer, / tcp /);
  assert.equal(await player.run(`
    const unrelatedPeer = new Peer();
    unrelatedPeer.setRemoteDescription(answer).then(() => unrelatedPeer.answer === answer);
  `), true);
});

test('pause, resume, and switching report played segments without losing short intervals', async t => {
  const player = loadPlayer(t);
  await player.attach(high);
  player.tick(4500);
  await player.emit('pause');
  player.tick(8000);
  await player.emit('play');
  await player.emit('playing');
  player.tick(3500);
  await player.emit('playing');
  player.tick(2500);
  player.tick(1250);
  await player.attach(economic);
  player.tick(900);
  await player.emit('ended');
  player.run('destroyPlayer()');
  await new Promise(setImmediate);

  const end = player.posts.filter(({ path }) => path === '/api/stat/play/end');
  assert.deepEqual(end.map(({ body }) => [body.streamName, body.playDuration]), [
    ['live/demo1-fwh_high', 4500],
    ['live/demo1-fwh_high', 6000],
    ['live/demo1-fwh_high', 1250],
    ['live/demo1-fwh_economic', 900]
  ]);
  assert.ok(end.every(({ body, keepalive }) => keepalive && body.reporter === 'abrplayer.js'));
});

test('heavy lag is reported once for the stalled stream before entering downgrade', async t => {
  const player = loadPlayer(t);
  await player.attach(high);
  player.run(`
    autoSelectActive = true;
    getStallDowngradeTarget = () => 'demo1-fwh_economic';
    const reportLag = ApiPostPlayLag;
    let lagReported = false;
    let lagReportedBeforeDowngrade = false;
    ApiPostPlayLag = (source, duration) => {
      lagReported = true;
      return reportLag(source, duration);
    };
    performDowngrade = () => {
      lagReportedBeforeDowngrade = lagReported;
      currentWebrtcUrl = ${JSON.stringify(economic)};
      ABRState.isSwitching = true;
    };
    downgradeForHeavyLag(6898, 'without new video data');
    downgradeForHeavyLag(7000, 'without new video data');
  `);
  await new Promise(setImmediate);

  assert.equal(player.run('lagReportedBeforeDowngrade'), true);
  const lag = player.posts.filter(({ path }) => path === '/api/stat/lag');
  assert.deepEqual(lag.map(({ body }) => [body.streamName, body.lagDuration, body.reporter]), [
    ['live/demo1-fwh_high', 6898, 'abrplayer.js']
  ]);
});

test('Tencent reports and logs a 2000 ms stall once across SDK and media events', async t => {
  const player = loadPlayer(t);
  const main = readFileSync(join(__dirname, '../abrplayer/js/v3/main.js'), 'utf8');
  player.run(`
    const pageProtocol = 'webrtc';
    let panel = '';
    const $ = () => ({ html: value => { panel = value; } });
    ${main.slice(main.indexOf('let lastPlayStats ='), main.indexOf("$('#snapshotPlay')"))}
  `);
  await player.attach(high);
  await player.emit('waiting');
  player.tick(1999);
  await player.emit('playing');
  assert.equal(player.run('tencentStallCount'), 0);
  await player.emit('debug', { data: { code: 1009 } });
  await player.emit('waiting');
  player.tick(2000);
  await player.emit('debug', { data: { code: 1010 } });
  await player.emit('playing');
  await new Promise(setImmediate);
  assert.equal(player.run('tencentStallCount'), 1);
  assert.match(player.run('panel'), /Stall Count:<\/span><span class="stat-val">1<\/span>/);
  assert.deepEqual(player.posts.filter(({ path }) => path === '/api/stat/lag').map(({ body }) => body.lagDuration), [2000]);
  assert.deepEqual(player.logs.filter(message => message.startsWith('[Lag] Playback stalled')), [
    '[Lag] Playback stalled 2000 ms (stream=live/demo1-fwh_high, cdn=video.example)',
  ]);

  await player.run(`
    let decodedFrames = 0;
    let receivedFrames = 0;
    let iceProtocol = 'udp';
    const peerConnection = { getStats: async () => new Map([
      ['v', { id: 'v', type: 'inbound-rtp', kind: 'video', codecId: 'avc', transportId: 'dtls',
        timestamp: Date.now(), framesReceived: receivedFrames, framesDecoded: decodedFrames,
        jitterBufferEmittedCount: decodedFrames, jitterBufferDelay: decodedFrames * 0.42,
        jitterBufferTargetDelay: decodedFrames * 0.4, totalDecodeTime: decodedFrames * 0.002,
        estimatedPlayoutTimestamp: Date.now(), nackCount: receivedFrames / 30, pliCount: 0 }],
      ['a', { id: 'a', type: 'inbound-rtp', kind: 'audio', codecId: 'opus', jitter: 0.003,
        jitterBufferEmittedCount: receivedFrames * 1600, jitterBufferTargetDelay: receivedFrames * 640,
        jitterBufferMinimumDelay: receivedFrames * 160, estimatedPlayoutTimestamp: Date.now() + 25 }],
      ['avc', { type: 'codec', mimeType: 'video/H264' }],
      ['opus', { type: 'codec', mimeType: 'audio/opus' }],
      ['dtls', { type: 'transport', selectedCandidatePairId: 'active' }],
      ['active', { type: 'candidate-pair', state: 'succeeded', remoteCandidateId: 'remote',
        currentRoundTripTime: 0.049 }],
      ['backup', { type: 'candidate-pair', state: 'succeeded', nominated: true,
        currentRoundTripTime: 0.003 }],
      ['remote', { type: 'remote-candidate', protocol: iceProtocol }],
    ]) };
    tcplayer.tech_ = { webrtcProvider: { webrtcPlayer: { webrtcConnection: { peerConnection } } } };
    onPlayStats({ video: { bitrate: 700000 }, audio: { bitrate: 56000 } }, tcplayer);
  `);
  const panel = player.run('panel');
  for (const value of ['H264', 'opus', '1280x720', '700 kbps', '56 kbps', '3.0 ms', '49.0 ms', 'N/A']) {
    assert.ok(panel.includes(`class="stat-val">${value}</span>`), value);
  }
  assert.ok(panel.includes('ICE-connection:</span><span class="stat-val">UDP</span>'));
  await player.run(`iceProtocol = 'tcp'; onPlayStats({}, tcplayer);`);
  assert.ok(player.run('panel').includes('ICE-connection:</span><span class="stat-val">TCP</span>'));
  const sample = async frames => {
    player.tick(1000);
    await player.run(`receivedFrames += 30; decodedFrames += ${frames}; onPlayStats({}, tcplayer);`);
  };
  for (let i = 0; i < 3; i++) await sample(24);
  assert.equal(player.run('tencentStallCount'), 1);
  for (let i = 0; i < 3; i++) await sample(18);
  assert.equal(player.run('tencentStallCount'), 2);
  assert.ok(player.logs.some(message => message.startsWith('[Tencent-Decode] interval=1.00s received=30 jitterOut=18 decoded=18') &&
    message.includes('jitterDelayMs=420.0 jitterTargetMs=400.0') && message.includes('decodeMsPerFrame=2.0 rttMs=49.0') &&
    message.includes('audioTargetMs=400.0 audioMinMs=100.0 audioMinusVideoMs=25.0 nack=1 pli=0')));
  await player.emit('waiting');
  await sample(0);
  await sample(0);
  await player.emit('playing');
  assert.equal(player.run('tencentStallCount'), 2);
  for (let i = 0; i < 5; i++) await sample(24);
  await sample(18);
  assert.equal(player.run('tencentStallCount'), 3);
});

for (const protocol of ['http-flv', 'hls']) {
  test(`${protocol} counts low FPS once per episode and deduplicates overlapping waiting`, async t => {
    const player = loadPlayer(t);
    const main = readFileSync(join(__dirname, '../abrplayer/js/v3/main.js'), 'utf8');
    const http = readFileSync(join(__dirname, '../abrplayer/js/v3/http-stream.js'), 'utf8');
    const startHttp = main.indexOf('async function startHttpStream(');
    const nextFunction = main.indexOf('\n}', startHttp) + 2;
    await player.run(`
      const pageProtocol = ${JSON.stringify(protocol)};
      let playRequestSeq = 0, ppcdnAudioOnly = false, lastPlayStats;
      const PPCDN_RESULT_TIMEOUT_MS = 8000;
      const beginPlayAttempt = () => {};
      const armPlayResultTimer = () => {};
      const renderPlayStats = () => {};
      const showPlayStats = stats => { lastPlayStats = stats; };
      const notifyPlaySuccess = () => {};
      const notifyPlayFailure = ({ message }) => { throw new Error(message); };
      const resolveHttpStreamSource = async () => ({
        url: 'https://edge.example/live/video.' + (pageProtocol === 'hls' ? 'm3u8' : 'flv'),
        stream: 'video', quality: 'high', audioOnly: false,
      });
      const docEvents = new EventTarget();
      document.addEventListener = docEvents.addEventListener.bind(docEvents);
      let totalFrames = 0, droppedFrames = 0;
      const video = Object.assign(new EventTarget(), {
        videoWidth: 1280, videoHeight: 720, paused: false,
        canPlayType: () => 'maybe', play: async () => {}, pause() {},
        getVideoPlaybackQuality: () => ({ totalVideoFrames: totalFrames, droppedVideoFrames: droppedFrames }),
      });
      window.mpegts = {
        Events: { MEDIA_INFO: 'media', STATISTICS_INFO: 'stats', ERROR: 'error' },
        getFeatureList: () => ({ mseLivePlayback: true }),
        createPlayer: () => ({ on() {}, attachMediaElement() {}, load() {} }),
      };
      ${http}
      destroyPlayer = () => window.HttpStreamPlayer.destroy();
      createVideoElementIfMissing = () => video;
      reattachFrozenFrame = () => {};
      ${main.slice(startHttp, nextFunction)}
      startHttpStream(false);
    `);
    const sample = (frames, dropped = 0) => {
      player.tick(1000);
      player.run(`totalFrames += ${frames}; droppedFrames += ${dropped}; video.dispatchEvent(new Event('timeupdate'));`);
    };
    player.run("video.dispatchEvent(new Event('playing'));");
    for (let i = 0; i < 3; i++) sample(24);
    assert.equal(player.run('lastPlayStats.stallCount'), 0);
    assert.equal(player.run('lastPlayStats.iceConnection'), 'TCP');
    for (let i = 0; i < 3; i++) sample(30, 12);
    assert.equal(player.run('lastPlayStats.stallCount'), 1);
    player.run("video.dispatchEvent(new Event('waiting'));");
    sample(0);
    sample(0);
    player.run("video.dispatchEvent(new Event('playing'));");
    assert.equal(player.run('lastPlayStats.stallCount'), 1);
    for (let i = 0; i < 5; i++) sample(24);
    sample(18);
    assert.equal(player.run('lastPlayStats.stallCount'), 2);
    await new Promise(setImmediate);
    assert.deepEqual(player.posts.filter(({ path }) => path === '/api/stat/lag').map(({ body }) => body.lagDuration), [2000]);
  });
}

test('stats panel renders ICE-connection TCP for FLV/HLS and WebRTC pair protocols', () => {
  const main = readFileSync(join(__dirname, '../abrplayer/js/v3/main.js'), 'utf8');
  let panel = '';
  const context = vm.createContext({
    $: () => ({ html: value => { panel = value; } }),
  });
  vm.runInContext(
    main.slice(main.indexOf('function renderPlayStats('), main.indexOf("$('#snapshotPlay')")),
    context,
  );
  context.renderPlayStats({ connectionType: 'edge-node', iceConnection: 'TCP', stallCount: 0 });
  assert.ok(panel.includes('ICE-connection:</span><span class="stat-val">TCP</span>'));
  context.renderPlayStats({ connectionType: 'edge-node', iceConnection: 'UDP' });
  assert.ok(panel.includes('ICE-connection:</span><span class="stat-val">UDP</span>'));
  context.renderPlayStats({});
  assert.ok(panel.includes('ICE-connection:</span><span class="stat-val">N/A</span>'));
});

const sdkDir = join(__dirname, '../abrplayer/js/ppcdn');

test('Tencent applies its playout target to late and replacement WebRTC receivers', async t => {
  const player = loadPlayer(t);
  await player.attach(high);
  player.run(`
    const videoReceiver = { jitterBufferTarget: null, playoutDelayHint: null };
    const audioReceiver = { playoutDelayHint: null };
    const connection = { peerConnection: { getReceivers: () => [videoReceiver, audioReceiver] } };
    tcplayer.tech_ = { webrtcProvider: { webrtcPlayer: { webrtcConnection: connection } } };
  `);
  await player.emit('loadedmetadata');
  assert.equal(player.run('videoReceiver.jitterBufferTarget'), 200);
  assert.equal(player.run('videoReceiver.playoutDelayHint'), null);
  assert.equal(player.run('audioReceiver.playoutDelayHint'), 0.2);

  player.run(`
    const reconnectedReceiver = {
      set jitterBufferTarget(value) { throw new Error('target unavailable'); },
      playoutDelayHint: null,
    };
    connection.peerConnection = { getReceivers: () => [reconnectedReceiver, {}] };
  `);
  await player.emit('webrtcstats');
  assert.equal(player.run('reconnectedReceiver.playoutDelayHint'), 0.2);

  player.run('window.location.search = "?env=test&bufferMs=1000";');
  await player.attach(high);
  player.run(`
    videoReceiver.jitterBufferTarget = null;
    connection.peerConnection = { getReceivers: () => [videoReceiver] };
    tcplayer.tech_ = { webrtcProvider: { webrtcPlayer: { webrtcConnection: connection } } };
  `);
  await player.emit('loadedmetadata');
  assert.equal(player.run('videoReceiver.jitterBufferTarget'), 1000);
});

test('PPCDN defaults to 200 ms and still applies an explicit buffer override', () => {
  const sdk = readFileSync(join(sdkDir, 'pplayer-sdk.js'), 'utf8');
  const moduleStart = sdk.indexOf('__modules["/buffer-config.mjs"]');
  const moduleEnd = sdk.indexOf('__modules[', moduleStart + 1);
  const modules = {};
  vm.runInNewContext(sdk.slice(moduleStart, moduleEnd), { __modules: modules });
  const buffer = {};
  modules['/buffer-config.mjs']({}, buffer);
  const video = { jitterBufferTarget: null };
  const audio = { playoutDelayHint: null };
  const pc = { getReceivers: () => [video, audio] };
  buffer.applyPlayoutBuffer(pc, buffer.DEFAULT_BUFFER_MS);
  assert.equal(video.jitterBufferTarget, 200);
  assert.equal(audio.playoutDelayHint, 0.2);
  buffer.applyPlayoutBuffer(pc, buffer.parseBufferMs('350'));
  assert.equal(video.jitterBufferTarget, 350);
  assert.equal(audio.playoutDelayHint, 0.35);
});

test('PPCDN decoder status distinguishes a software fallback from the hardware decoder name', () => {
  const sdk = readFileSync(join(sdkDir, 'pplayer-sdk.js'), 'utf8');
  const source = sdk.slice(sdk.indexOf('function decoderStatus('), sdk.indexOf('function decodeDiagnosticDetails('));
  const status = vm.runInNewContext(`${source}\ndecoderStatus`);
  assert.match(status({ decoderImplementation: 'ExternalDecoder (D3D11VideoDecoder)' }), /^mode=hardware /);
  assert.match(status({ decoderImplementation: 'FFmpeg (fallback from: ExternalDecoder (D3D11VideoDecoder))' }), /^mode=software /);
  assert.match(status({ powerEfficientDecoder: true }), /^mode=unknown .* powerEfficient=true$/);
});

test('PPCDN decode logs compare per-frame buffer timings from the same sample', () => {
  const sdk = readFileSync(join(sdkDir, 'pplayer-sdk.js'), 'utf8');
  const source = sdk.slice(sdk.indexOf('function decodeDiagnosticDetails('), sdk.indexOf('async function updateStats('));
  const details = vm.runInNewContext(`${source}\ndecodeDiagnosticDetails`);
  const previous = { jitterBufferEmittedCount: 10, jitterBufferDelay: 2, jitterBufferTargetDelay: 2 };
  const report = { jitterBufferEmittedCount: 20, jitterBufferDelay: 16, jitterBufferTargetDelay: 12 };
  assert.match(details(report, previous, 10), /jitterOut=10 jitterDelayMs=1400\.0 jitterTargetMs=1000\.0 jitterMinMs=-/);
});

async function mountPpcdn(player) {
  const wrapper = readFileSync(join(sdkDir, 'ppcdn.js'), 'utf8');
  player.run(`
    document.querySelector = () => null;
    const loadPpcdnModule = async () => ({ default: {
      async create({ onPlaybackLag, onPlaySessionStart, onPlaySessionEnd }) {
        window.pplayer = { onPlaybackLag, onPlaySessionStart, onPlaySessionEnd };
        return { async play() {} };
      }
    } });
    ${wrapper.replace('await import(', 'await loadPpcdnModule(')}
  `);
  await player.run('window.PpcdnPlayer.play({ streamName: "demo1-fwh" })');
}

test('PPCDN reports and logs qualifying stalls once with the current user and game round', async t => {
  const player = loadPlayer(t);
  await mountPpcdn(player);
  const sdk = readFileSync(join(sdkDir, 'pplayer-sdk.js'), 'utf8');
  const trackerStart = sdk.indexOf('__modules["/lag-tracker.mjs"]');
  const trackerModule = sdk.slice(trackerStart, sdk.indexOf('__modules[', trackerStart + 1));
  const stallStart = sdk.indexOf('function incrementPlaybackStallCount(');
  const finishStall = sdk.slice(stallStart, sdk.indexOf("video.addEventListener('playing'", stallStart));
  player.run(`
    const __modules = {};
    ${trackerModule}
    const lagExports = {};
    __modules['/lag-tracker.mjs']({}, lagExports);
    const { DEFAULT_LAG_THRESHOLD_MS } = lagExports;
    const FPS_LOW_THRESHOLD = 24;
    const lagTracker = new lagExports.LagTracker();
    let videoFreezeSince = null;
    const countRow = {};
    const statsContainer = { querySelector: () => countRow };
    const telemetrySession = null;
    const reader = { conf: { url: 'https://edge.example/app/demo1-fwh/h264/whep?txTime=123' } };
    ${finishStall}
    lagTracker.beginStall(1000);
    endPlaybackStall(2999);
    setPlaybackStatRound('000041');
    lagTracker.beginStall(3100);
    videoFreezeSince = 3000;
    endPlaybackStall(5000);
    endPlaybackStall(5001);
    setPlaybackStatRound('000042');
    videoFreezeSince = 6000;
    endPlaybackStall(12100);
  `);
  await new Promise(setImmediate);

  assert.equal(player.run('countRow.textContent'), 2);
  assert.equal(player.run('lagTracker.reset(); lagTracker.playbackStallCount'), 0);
  const lag = player.posts.filter(({ path }) => path === '/api/stat/lag');
  assert.deepEqual(lag.map(({ body }) => [body.gameUserId, body.gameRound, body.lagDuration]), [
    ['007', '000041', 2000],
    ['007', '000042', 6100],
  ]);
  assert.ok(lag.every(({ body }) => body.streamName === 'live/demo1-fwh' && body.cdnName === 'edge.example'));
  assert.deepEqual(player.logs.filter(message => message.startsWith('[Lag] Playback stalled')), [
    '[Lag] Playback stalled 2000 ms (stream=live/demo1-fwh, cdn=edge.example)',
    '[Lag] Playback stalled 6100 ms (stream=live/demo1-fwh, cdn=edge.example)',
  ]);

  player.run(`
    trackLowFpsStall(24);
    trackLowFpsStall(null);
  `);
  assert.equal(player.run('lagTracker.playbackStallCount'), 0);
  player.run(`
    trackLowFpsStall(23.9);
    trackLowFpsStall(null);
    trackLowFpsStall(12);
  `);
  assert.equal(player.run('countRow.textContent'), 1);
  player.run(`
    lagTracker.beginStall(7000);
    trackLowFpsStall(24);
    endPlaybackStall(9500);
    trackLowFpsStall(23.5);
  `);
  assert.equal(player.run('countRow.textContent'), 2);
  await new Promise(setImmediate);
  assert.deepEqual(player.posts.filter(({ path }) => path === '/api/stat/lag').map(({ body }) => body.lagDuration), [2000, 6100, 2500]);
});

test('PPCDN session start and end send the event-time game round to StatAPI', async t => {
  const player = loadPlayer(t);
  await mountPpcdn(player);
  const sdk = readFileSync(join(sdkDir, 'pplayer-sdk.js'), 'utf8');
  const sessionReporting = sdk.slice(sdk.indexOf('function playSessionAuthFields('), sdk.indexOf('// A tab closing without going through stopStream'));
  player.run(`
    let playSessionId, playSessionStartedAt, playSessionHeartbeatTimer, telemetrySession, pendingAbrTelemetry;
    const activePlayConfig = { appId: 'app', streamName: 'demo1-fwh', ppcenter: 'https://ppcenter.example' };
    const reader = { conf: { url: 'https://edge.example/app/demo1-fwh/h264/whep?txTime=123' } };
    const playReportIpv4 = '';
    const lagTracker = { count: 0, durationMs: 0 };
    function currentQualityLevel() { return '720p'; }
    function openTelemetrySession() {}
    function emitTelemetry() {}
    function flushTelemetry() {}
    let unloadPayload;
    navigator.sendBeacon = (url, blob) => {
      unloadPayload = blob.text().then(text => ({ path: new URL(url).pathname, body: JSON.parse(text) }));
      return true;
    };
    ${sessionReporting}
    setPlaybackStatRound('000041');
    startPlaySession(activePlayConfig, 'edge', 125);
    startPlaySession(activePlayConfig, 'edge', 250);
  `);
  player.tick(6400);
  player.run(`
    setPlaybackStatRound('000042');
    stopPlaySession();
    stopPlaySession();
    initPlaybackStatContext(new URLSearchParams());
    setPlaybackStatRound('');
    startPlaySession(activePlayConfig, 'edge');
  `);
  player.tick(1500);
  const unloadPayload = await player.run(`
    setPlaybackStatRound('000043');
    stopPlaySession('client_stopped', { beacon: true });
    unloadPayload;
  `);
  const reports = player.posts.filter(({ path }) => path.startsWith('/api/stat/'));
  assert.deepEqual(reports.map(({ path, body }) => [path, body.gameUserId, body.gameRound]), [
    ['/api/stat/play/start', '007', '000041'],
    ['/api/stat/play/end', '007', '000042'],
    ['/api/stat/play/start', '000000', ''],
    ['/api/stat/play/end', '000000', '000043'],
  ]);
  assert.ok(reports.every(({ body }) => body.streamName === 'live/demo1-fwh' && body.cdnName === 'edge.example'));
  assert.equal(reports[0].body.waitMiliTime, 125);
  assert.equal(reports[0].body.quality, '720p');
  assert.equal(reports[1].body.playDuration, 6400);
  assert.equal(reports[3].body.playDuration, 1500);
  assert.equal(reports[3].keepalive, true);
  const ppcenterReports = [...player.posts.filter(({ path }) => path.startsWith('/v1/play/session/')), unloadPayload];
  assert.equal(ppcenterReports.length, 4);
  assert.ok(ppcenterReports.every(({ body }) => !('gameUserId' in body) && !('gameRound' in body)));
});

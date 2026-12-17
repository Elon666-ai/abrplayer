const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const standard = 'webrtc://video.example/live/demo1-fwh_standard';
const standardName = 'demo1-fwh_standard';

// TCPlayer's WebRTC tech reports an autoplay block as its own `blocked` event
// (TXLivePlayer -2003 while the video track is active), and the non-WebRTC
// autoplay path does the same when play() rejects. abrplayer.js must turn that
// into an autoplay-blocked result so the game host can leave its loading mask.
function load(t) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'] });
  const players = [];
  const blocked = [];
  const promptButton = { onclick: null };
  const prompt = {
    hidden: true,
    querySelector(selector) { return selector === 'button' ? promptButton : null; }
  };
  const context = vm.createContext({
    document: {
      cookie: '',
      visibilityState: 'visible',
      getElementById: id => id === 'autoplay-blocked' ? prompt : null
    },
    window: { location: { search: '?env=test' } },
    navigator: { userAgent: 'ios-autoplay-test' },
    console: { log() {}, warn() {}, error() {} },
    Date,
    performance: { now: () => Date.now() },
    URLSearchParams,
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    __players: players,
    notifyAutoplayBlocked: info => blocked.push(info || {}),
    TCPlayer: class {
      constructor() {
        this.events = new Map();
        players.push(this);
      }
      on(name, listener) { this.events.set(name, listener); }
      off(name) { this.events.delete(name); }
      ready() {}
      paused() { return false; }
      videoWidth() { return 1280; }
      videoHeight() { return 720; }
    }
  });
  const run = code => vm.runInContext(code, context);
  for (const script of ['utils.js', 'abrplayer.js']) {
    const file = join(__dirname, '../abrplayer/js/v3', script);
    vm.runInContext(readFileSync(file, 'utf8'), context, { filename: file });
  }
  run(`
    initPowerMonitor = () => {};
    cleanupPlayerDom = () => {};
    createVideoElementIfMissing = () => null;
    applyCanvasLayout = () => {};
    updateCanvasProfile = () => {};
    applyPlayerAudioSettings = () => {};
    setVideoPlaybackVisible = () => {};
    unfreezeLastFrame = () => {};
    shouldStoreFallbackSnapshot = () => false;
    startMonitorLoop = () => {};
  `);
  return {
    run,
    blocked,
    prompt,
    promptButton,
    attach(source = standard) {
      run(`
        currentWebrtcUrl = ${JSON.stringify(source)};
        ABRState.currentStream = getBareStreamNameFromUrl(currentWebrtcUrl);
        attachPlayer({ source: currentWebrtcUrl });
      `);
      return players.at(-1);
    }
  };
}

test('the SDK blocked event reports an autoplay block to the embed', t => {
  const harness = load(t);
  const player = harness.attach();

  const onBlocked = player.events.get('blocked');
  assert.equal(typeof onBlocked, 'function');
  onBlocked();

  assert.equal(player.__abrAutoplayBlocked, true);
  assert.equal(harness.blocked.length, 1);
  assert.equal(harness.blocked[0].stream, standardName);
});

test('the initial-start watchdog reports a paused element with flowing media as blocked', t => {
  const harness = load(t);
  const player = harness.attach();
  // iOS Safari keeps the element paused even though the WebRTC track already
  // delivered frames; player.play() cannot recover without a user gesture.
  player.paused = () => true;
  player.__abrMediaSeen = true;

  harness.run(`
    autoSelectActive = true;
    ABRState.isSwitching = true;
    ABRState.currentStream = ${JSON.stringify(standardName)};
    ABRState.currentStreamHasPlayed = false;
    ABRState.switchStallCount = 0;
    armSwitchWatchdog(__players[__players.length - 1], 'initial_start', 1000);
  `);
  t.mock.timers.tick(1000);

  assert.equal(player.__abrAutoplayBlocked, true);
  assert.equal(harness.blocked.length, 1);
});

test('an unexpected iOS pause retries the same media and resumes after a gesture', async t => {
  const harness = load(t);
  const player = harness.attach();
  harness.run(`
    navigator.userAgent = 'iPhone';
    ABRState.currentStreamHasPlayed = true;
    const video = { srcObject: {}, paused: true, calls: 0, allowed: false, muted: false,
      async play() {
        this.calls++;
        if (!this.allowed) throw new Error('gesture required');
        this.paused = false;
      }
    };
    getActiveVideoElement = () => video;
  `);
  await player.events.get('pause')();
  assert.equal(harness.run('video.calls'), 1);
  for (const delay of [300, 1000, 2500, 5000]) {
    t.mock.timers.tick(delay);
    await Promise.resolve();
  }
  assert.equal(harness.run('video.calls'), 5);
  harness.run('video.allowed = true; resumeIosVideo(tcplayer, true)');
  await Promise.resolve();
  assert.equal(harness.run('video.paused'), false);
  assert.equal(harness.run('video.muted'), false);
  assert.equal(player.__abrIosVideoResume, null);
  assert.equal(harness.blocked.length, 0);
});

test('a viewer pause on iOS stays paused after a lifecycle event', async t => {
  const harness = load(t);
  const player = harness.attach();
  t.mock.timers.tick(2000);
  harness.run(`
    navigator.userAgent = 'iPhone';
    ABRState.currentStreamHasPlayed = true;
    ABRState.lastUserInputAt = Date.now();
    const video = { srcObject: {}, paused: true, calls: 0, async play() { this.calls++; } };
    getActiveVideoElement = () => video;
  `);
  await player.events.get('pause')();
  harness.run("handlePageResume('visibilitychange', 10000)");
  t.mock.timers.tick(1500);
  assert.equal(harness.run('video.calls'), 0);
  assert.equal(harness.run('ABRState.userPaused'), true);
});

test('an iOS gesture can recover a playback request still pending from an automatic retry', async t => {
  const harness = load(t);
  const player = harness.attach();
  harness.run(`
    navigator.userAgent = 'iPhone';
    ABRState.currentStreamHasPlayed = true;
    let rejectFirst;
    const video = { srcObject: {}, paused: true, calls: 0, play() {
      if (++this.calls === 1) return new Promise((_, reject) => { rejectFirst = reject; });
      this.paused = false;
      return Promise.resolve();
    } };
    getActiveVideoElement = () => video;
  `);
  await player.events.get('pause')();
  harness.run("resumeIosVideo(tcplayer, true); rejectFirst(new Error('old request'))");
  await Promise.resolve();
  t.mock.timers.tick(1000);
  assert.equal(harness.run('video.calls'), 2);
  assert.equal(harness.run('video.paused'), false);
});

test('an autoplay block retries muted and clears silently on playback', async t => {
  const harness = load(t);
  const player = harness.attach();
  harness.run(`
    playerMuted = false;
    let resolvePlay;
    const attempts = [];
    __players[0].play = () => {
      attempts.push(playerMuted);
      return new Promise(resolve => { resolvePlay = resolve; });
    };
  `);

  player.events.get('blocked')();

  assert.equal(player.__abrAutoplayBlocked, true);
  assert.equal(harness.blocked.length, 1);
  assert.equal(harness.run('playerMuted'), true);
  assert.equal(harness.run('attempts.length'), 1);
  assert.equal(harness.run('attempts[0]'), true);

  harness.run('resolvePlay();');
  await Promise.resolve();
  assert.equal(player.__abrAutoplayBlocked, false);
  assert.equal(player.__abrAutoplayResume, null);
});

test('a blocked player retries on timers and on the next gesture without a prompt', async t => {
  const harness = load(t);
  const player = harness.attach();
  harness.run(`
    playerMuted = true;
    let allow = false;
    let calls = 0;
    __players[0].play = () => {
      calls++;
      if (!allow) return Promise.reject(Object.assign(new Error('gesture required'), { name: 'NotAllowedError' }));
      __players[0].paused = () => false;
      return Promise.resolve();
    };
  `);

  player.events.get('blocked')();
  assert.equal(harness.run('calls'), 1);
  await Promise.resolve();
  assert.equal(player.__abrAutoplayBlocked, true);

  t.mock.timers.tick(300);
  await Promise.resolve();
  assert.equal(harness.run('calls'), 2);

  harness.run('allow = true; retryAutoplayBlockedPlayback(tcplayer, true)');
  await Promise.resolve();
  assert.equal(player.__abrAutoplayBlocked, false);
  assert.equal(harness.run('calls'), 3);
});

test('a blocked player renders on canvas and stops timer retries', async t => {
  const harness = load(t);
  const player = harness.attach();
  harness.run(`
    playerMuted = true;
    const video = { srcObject: {}, paused: true };
    getActiveVideoElement = () => video;
    let playCalls = 0;
    window.WebRtcPresentation = {
      attachOptions: null,
      forceCalls: 0,
      releases: 0,
      onUnavailable: null,
      attach(video, options) { this.attachOptions = options; },
      forceCanvas(video, options) {
        this.forceCalls++;
        if (options && options.onCanvasUnavailable) this.onUnavailable = options.onCanvasUnavailable;
        return true;
      },
      releaseCanvas() { this.releases++; return false; }
    };
    __players[0].play = () => {
      playCalls++;
      return Promise.reject(Object.assign(new Error('gesture required'), { name: 'NotAllowedError' }));
    };
  `);

  player.events.get('blocked')();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(harness.run('playCalls'), 1);
  assert.equal(harness.run('window.WebRtcPresentation.forceCalls'), 1);
  assert.equal(harness.run('typeof window.WebRtcPresentation.attachOptions.onCanvasUnavailable'), 'function');
  assert.equal(harness.prompt.hidden, true);
  assert.equal(player.__abrAutoplayBlocked, true);
  assert.equal(player.__abrAutoplayCanvasFallback, true);

  for (const delay of [300, 1000, 2500, 5000]) {
    t.mock.timers.tick(delay);
    await Promise.resolve();
  }
  assert.equal(harness.run('playCalls'), 1);

  harness.run(`
    __players[0].paused = () => false;
    __players[0].play = () => { playCalls++; return Promise.resolve(); };
    retryAutoplayBlockedPlayback(tcplayer, true);
  `);
  await Promise.resolve();
  assert.equal(harness.run('playCalls'), 2);
  assert.equal(player.__abrAutoplayBlocked, false);
  assert.equal(player.__abrAutoplayCanvasFallback, false);
  assert.equal(harness.run('window.WebRtcPresentation.releases'), 1);
  assert.equal(harness.prompt.hidden, true);
});

test('a blocked player falls back to the Tap to play prompt when canvas is unavailable', async t => {
  const harness = load(t);
  const player = harness.attach();
  harness.run(`
    playerMuted = true;
    const video = { srcObject: {}, paused: true };
    getActiveVideoElement = () => video;
    let playCalls = 0;
    window.WebRtcPresentation = {
      forceCalls: 0,
      releases: 0,
      attach() {},
      forceCanvas() { this.forceCalls++; return false; },
      releaseCanvas() { this.releases++; return false; }
    };
    __players[0].play = () => {
      playCalls++;
      if (playerMuted && !__players[0].allowed) {
        return Promise.reject(Object.assign(new Error('gesture required'), { name: 'NotAllowedError' }));
      }
      return Promise.resolve();
    };
  `);

  player.events.get('blocked')();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(harness.run('playCalls'), 1);
  assert.equal(harness.run('window.WebRtcPresentation.forceCalls'), 1);
  assert.equal(harness.prompt.hidden, false);
  assert.equal(player.__abrAutoplayBlocked, true);
  assert.equal(player.__abrAutoplayCanvasFallback, false);

  harness.run(`
    __players[0].allowed = true;
    __players[0].paused = () => false;
    __players[0].play = () => { playCalls++; return Promise.resolve(); };
  `);
  harness.promptButton.onclick({ preventDefault() {}, stopPropagation() {} });
  await Promise.resolve();

  assert.equal(harness.run('playCalls'), 2);
  assert.equal(player.__abrAutoplayBlocked, false);
  assert.equal(harness.prompt.hidden, true);
});

test('canvas failure after activation falls back to the Tap to play prompt', async t => {
  const harness = load(t);
  const player = harness.attach();
  harness.run(`
    playerMuted = true;
    const video = { srcObject: {}, paused: true };
    getActiveVideoElement = () => video;
    window.WebRtcPresentation = {
      attach() {},
      forceCanvas(video, options) {
        this.onUnavailable = options && options.onCanvasUnavailable;
        return true;
      },
      releaseCanvas() { return false; }
    };
    __players[0].play = () => Promise.reject(
      Object.assign(new Error('gesture required'), { name: 'NotAllowedError' })
    );
  `);

  player.events.get('blocked')();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(harness.prompt.hidden, true);
  assert.equal(player.__abrAutoplayCanvasFallback, true);

  harness.run("window.WebRtcPresentation.onUnavailable(new Error('decoded frames unavailable'));");
  assert.equal(player.__abrAutoplayCanvasFallback, false);
  assert.equal(harness.prompt.hidden, false);
  assert.equal(player.__abrAutoplayBlocked, true);
});

test('the page includes a hidden Tap to play fallback prompt', () => {
  const html = readFileSync(join(__dirname, '../abrplayer/index.html'), 'utf8');
  assert.match(html, /id="autoplay-blocked"[^>]*hidden/);
  assert.match(html, /class="autoplay-resume-button"[^>]*>Tap to play</);
  const css = readFileSync(join(__dirname, '../abrplayer/css/main.css'), 'utf8');
  assert.match(css, /\.autoplay-blocked\[hidden\]/);
  assert.match(css, /\.autoplay-resume-button/);
});

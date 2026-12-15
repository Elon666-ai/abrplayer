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
  const context = vm.createContext({
    document: { cookie: '', visibilityState: 'visible', getElementById: () => null },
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

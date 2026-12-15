const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const sdk = readFileSync(join(__dirname, '../abrplayer/js/ppcdn/pplayer-sdk.js'), 'utf8');

function loadTransportHelpers() {
  const source = sdk.slice(
    sdk.indexOf('function requestedInitialHeight('),
    sdk.indexOf('// An explicit playback setting may select a starting layer'),
  );
  const context = vm.createContext({
    window: { location: { search: '' } },
    URL,
    URLSearchParams,
  });
  vm.runInContext(`${sdk.match(/const ICE_TCP_MIN_HEIGHT = \d+;/)[0]}\n${source}`, context);
  return context;
}

test('PPCDN maps the requested layer height to an ICE transport like Tencent', () => {
  const helpers = loadTransportHelpers();
  assert.equal(helpers.iceTransportForQuality('1440p'), 'tcp');
  assert.equal(helpers.iceTransportForQuality('1080p'), 'tcp');
  assert.equal(helpers.iceTransportForQuality('1080'), 'tcp');
  assert.equal(helpers.iceTransportForQuality('720p'), 'tcp');
  assert.equal(helpers.iceTransportForQuality('720'), 'tcp');
  assert.equal(helpers.iceTransportForQuality('360p'), 'udp');
  assert.equal(helpers.iceTransportForQuality('480p'), 'udp');
  for (const unknown of ['auto', 'abr', '-1', 'original', 'high', '7', '']) {
    assert.equal(helpers.iceTransportForQuality(unknown), null, unknown);
  }
});

test('PPCDN resolves the play transport from an explicit option, the pinned layer or initialHeight', () => {
  const helpers = loadTransportHelpers();
  helpers.window.location.search = '?env=test';
  assert.equal(helpers.resolveSessionIceTransport({ quality: '1080p' }), 'tcp');
  assert.equal(helpers.resolveSessionIceTransport({ quality: '480p' }), 'udp');
  assert.equal(helpers.resolveSessionIceTransport({ iceTransport: 'udp', quality: '1080p' }), 'udp');
  assert.equal(helpers.resolveSessionIceTransport({ iceTransport: 'tcp', quality: '480p' }), 'tcp');
  assert.equal(helpers.resolveSessionIceTransport({}), null);
  assert.equal(helpers.resolveSessionIceTransport({ quality: 'auto' }), null);

  helpers.window.location.search = '?env=test&initialHeight=1080';
  assert.equal(helpers.resolveSessionIceTransport({}), 'tcp');
  helpers.window.location.search = '?env=test&initialHeight=720';
  assert.equal(helpers.resolveSessionIceTransport({}), 'tcp');
  helpers.window.location.search = '?env=test&initialHeight=360';
  assert.equal(helpers.resolveSessionIceTransport({}), 'udp');

  // A WHEP URL's own initialHeight is honoured before the page query.
  helpers.window.location.search = '';
  assert.equal(helpers.resolveSessionIceTransport({}, 'https://edge.example/whep?initialHeight=1080'), 'tcp');
});

test('PPCDN hands the requested transport to the WHEP reader and skips the startup race', () => {
  const source = sdk.slice(
    sdk.indexOf('function negotiateAndConnect('),
    sdk.indexOf('// mmx only accepts the ABR control WebSocket'),
  );
  assert.match(source, /const requestedTransport = platform \? sessionIceTransport : null;/);
  assert.match(source, /platform && !rememberedTransport && !requestedTransport \? createEdgeTransportRace\(url, generation\) : null/);
  assert.match(source, /createReader\(race \? 'udp' : requestedTransport \|\| rememberedTransport \|\| undefined\)/);
  assert.match(source, /if \(race\) createReader\('tcp'\);/);
});

function openHighLayerPolicy() {
  let now = 0;
  let attempts = 0;
  const abrEngine = {
    isAutoMode: true,
    currentTrackId: 7,
    audioTrackId: 1,
    videoTrackIds: [3, 7],
    layerSettledAt: 0,
    trackRegistry: {
      3: { id: 3, type: 'video', width: 640, height: 360 },
      7: { id: 7, type: 'video', width: 1280, height: 720 },
    },
  };
  const reader = {
    forceTcp: false,
    lastAnswerHasTcp: true,
    conf: {},
    canSwitchTransport: () => true,
    restartWithTcp() { attempts++; this.forceTcp = true; return true; },
  };
  const context = vm.createContext({
    abrEngine,
    reader,
    highLayerUdpObservation: null,
    sessionIceTransport: null,
    playbackVisibilityRevision: 0,
    ICE_TCP_MIN_HEIGHT: 720,
    performance: { now: () => now },
    console: { warn() {} },
  });
  const source = sdk.slice(
    sdk.indexOf('function selectedCandidatePairOf('),
    sdk.indexOf('function retryStartupOverTcp('),
  );
  vm.runInContext(
    `${sdk.match(/const LOW_LAYER_TCP_RECONNECT_MS = [\d_]+;/)[0]}\n` +
    `${sdk.slice(sdk.indexOf('function iceTransportForLayerHeight('), sdk.indexOf('// An explicit iceTransport wins'))}\n` +
    `${source}`,
    context,
  );

  let pc = {};
  return {
    abrEngine,
    get attempts() { return attempts; },
    get sessionTransport() { return context.sessionIceTransport; },
    replacePeer() { pc = {}; },
    sample(at, { protocol = 'udp', eligible = true } = {}) {
      now = at;
      const stats = [
        { id: 'transport', type: 'transport', selectedCandidatePairId: 'selected' },
        { id: 'selected', type: 'candidate-pair', state: 'succeeded', remoteCandidateId: 'active-remote' },
        { id: 'active-remote', protocol },
      ];
      const { pair, byId } = context.selectedCandidatePairOf(stats);
      return context.maybeSwitchHighLayerToTcp(pc, pair, byId, eligible);
    },
    pick(trackId) {
      context.applyQualityIceTransport(trackId);
    },
  };
}

test('PPCDN moves a settled 720p layer from UDP to TCP once', () => {
  const policy = openHighLayerPolicy();
  assert.equal(policy.sample(0), false);
  assert.equal(policy.sample(9_999), false);
  assert.equal(policy.sample(10_000), true);
  assert.equal(policy.attempts, 1);
  policy.replacePeer();
  assert.equal(policy.sample(50_000), false);
  assert.equal(policy.sample(80_000), false);
  assert.equal(policy.attempts, 1);
});

test('PPCDN keeps lower layers, TCP sessions and interrupted samples on the current transport', () => {
  for (const setup of [
    policy => { policy.abrEngine.currentTrackId = 3; },
    policy => { policy.abrEngine.layerSettledAt = 50_000; },
    policy => policy.replacePeer(),
    policy => policy.sample(50_000, { protocol: 'tcp' }),
    policy => policy.sample(50_000, { eligible: false }),
  ]) {
    const policy = openHighLayerPolicy();
    policy.sample(0);
    setup(policy);
    assert.equal(policy.sample(50_000), false);
    assert.equal(policy.attempts, 0);
  }
});

test('PPCDN follows a manual TCP-layer pick with a TCP session and a 360p pick with UDP', () => {
  const policy = openHighLayerPolicy();
  policy.pick(7);
  assert.equal(policy.sessionTransport, 'tcp');
  assert.equal(policy.attempts, 1);

  const lower = openHighLayerPolicy();
  lower.pick(3);
  assert.equal(lower.sessionTransport, 'udp');
  assert.equal(lower.attempts, 0);

  const alreadyTcp = openHighLayerPolicy();
  alreadyTcp.pick(7);
  alreadyTcp.pick(7);
  assert.equal(alreadyTcp.attempts, 1);
});

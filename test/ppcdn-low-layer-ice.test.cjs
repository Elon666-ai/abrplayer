const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const sdk = readFileSync(join(__dirname, '../abrplayer/js/ppcdn/pplayer-sdk.js'), 'utf8');

function openPolicy() {
  let now = 0;
  let attempts = 0;
  const abrEngine = { isAutoMode: true, currentTrackId: 3, videoTrackIds: [3, 7], layerSettledAt: 0 };
  const reader = { restartWithTcp() { attempts++; return true; } };
  const context = vm.createContext({
    abrEngine,
    reader,
    lowLayerUdpObservation: null,
    playbackVisibilityRevision: 0,
    performance: { now: () => now },
    console: { warn() {} },
  });
  // Load the policy without initializing the SDK's browser UI.
  const source = sdk.slice(sdk.indexOf('function selectedCandidatePairOf('), sdk.indexOf('function retryStartupOverTcp('));
  vm.runInContext(`${sdk.match(/const LOW_LAYER_TCP_RECONNECT_MS = [\d_]+;/)[0]}\n${source}`, context);

  let pc = {};
  return {
    abrEngine,
    get attempts() { return attempts; },
    replacePeer() { pc = {}; },
    changeVisibility() { context.playbackVisibilityRevision++; },
    sample(at, { protocol = 'udp', eligible = true } = {}) {
      now = at;
      const stats = [
        { id: 'transport', type: 'transport', selectedCandidatePairId: 'selected' },
        { id: 'selected', type: 'candidate-pair', state: 'succeeded', remoteCandidateId: 'active-remote' },
        { id: 'backup', type: 'candidate-pair', state: 'succeeded', nominated: true, remoteCandidateId: 'backup-remote' },
        { id: 'active-remote', protocol },
        { id: 'backup-remote', protocol: 'udp' },
      ];
      const { pair, byId } = context.selectedCandidatePairOf(stats);
      return context.maybeSwitchLowLayerToTcp(pc, pair, byId, eligible);
    },
  };
}

test('PPCDN tries TCP once at 120 seconds on the lowest video layer over UDP', () => {
  const policy = openPolicy();
  assert.equal(policy.sample(0), false);
  assert.equal(policy.sample(119_999), false);
  assert.equal(policy.sample(120_000), true);
  policy.replacePeer();
  assert.equal(policy.sample(121_000), false);
  assert.equal(policy.sample(241_000), false);
  assert.equal(policy.attempts, 1);
});

test('PPCDN restarts the observation when the layer, peer, visibility or selected transport changes', () => {
  for (const interrupt of [
    policy => { policy.abrEngine.layerSettledAt = 60_000; },
    policy => policy.replacePeer(),
    policy => policy.changeVisibility(),
    policy => policy.sample(60_000, { protocol: 'tcp' }),
    policy => policy.sample(60_000, { eligible: false }),
  ]) {
    const policy = openPolicy();
    policy.sample(0);
    interrupt(policy);
    assert.equal(policy.sample(61_000), false);
    assert.equal(policy.sample(120_000), false);
    assert.equal(policy.sample(181_000), true);
  }
});

test('PPCDN skips manual quality, higher layers, audio-only and single-layer streams', () => {
  for (const state of [
    { isAutoMode: false },
    { currentTrackId: 7 },
    { currentTrackId: 0 },
    { videoTrackIds: [3] },
  ]) {
    const policy = openPolicy();
    Object.assign(policy.abrEngine, state);
    policy.sample(0);
    assert.equal(policy.sample(120_000), false);
    assert.equal(policy.attempts, 0);
  }
});

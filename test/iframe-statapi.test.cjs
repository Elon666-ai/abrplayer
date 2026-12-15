const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');

const playerRoot = join(__dirname, '../abrplayer');
const source = 'webrtc://video.example/live/demo1-fwh_standard?signature=fixture';
const statPaths = ['/api/stat/play/start', '/api/stat/play/end', '/api/stat/lag'];

async function loadPlayer(params, { iframe = true } = {}) {
  const windowEvents = new Map();
  const documentEvents = new Map();
  const hostEvents = [];
  const requests = [];
  const stats = [];
  const parent = { postMessage: message => hostEvents.push(message) };
  const window = {
    parent,
    location: { search: new URLSearchParams({ embedded: '1', autoplay: '1', site: 'demo1', ...params }).toString() },
    addEventListener: (name, listener) => windowEvents.set(name, listener)
  };
  if (!iframe) window.parent = window;
  const classList = { add() {} };
  const context = vm.createContext({
    window,
    URLSearchParams,
    currentSiteName: 'studio_demo1',
    playerMuted: false,
    navigator: { userAgent: 'regression-test' },
    console: { log() {}, warn() {}, error() {} },
    document: {
      cookie: '',
      documentElement: { classList },
      body: { classList, setAttribute() {}, removeAttribute() {} },
      getElementById: () => null,
      addEventListener: (name, listener) => documentEvents.set(name, listener)
    },
    $: () => ({ on() {} }),
    setPlayerMuted(muted) {
      context.playerMuted = muted;
      context.notifyMuteChange(muted);
    },
    async fetch(url, options) {
      requests.push({ url, method: options.method });
      if (options.method === 'POST') stats.push({ url, body: JSON.parse(options.body) });
      return { ok: options.method === 'POST' };
    }
  });
  const run = (code, filename) => vm.runInContext(code, context, { filename });
  for (const script of ['utils.js', 'main.js']) {
    run(readFileSync(join(playerRoot, 'js/v3', script), 'utf8'), script);
  }
  // Exercise page startup and the real message handler, while replacing DOM
  // widgets and network media playback with deterministic test doubles.
  run(`
    let playbackStarts = 0;
    const livePreview = { start() {}, stop() {} };
    populateCdnSelect = () => {};
    populateStreamSelect = async () => {};
    updateAutoWebrtcUrlPreview = () => {};
    selectedQualityLevel = () => 'auto';
    startSelectedQuality = async () => {
      playbackStarts++;
      beginPlayAttempt();
      notifyPlaySuccess({ resolution: 'unknown' });
    };
  `, 'player-test-doubles.js');
  await documentEvents.get('DOMContentLoaded')();

  return {
    requests,
    stats,
    hostEvents,
    run,
    playbackStarts: () => run('playbackStarts'),
    async command(fields, sender = parent) {
      windowEvents.get('message')({ source: sender, data: { type: 'abrplayer:set', ...fields } });
      await run('embedCommandQueue');
    },
    async report() {
      await context.ApiPostStartPlay(source, true, 'ok', 35, -1, true);
      await context.ApiPostEndPlay(source, 6000);
      await context.ApiPostPlayLag(source, 5100);
    }
  };
}

test('iframe playback and statistics continue before, during, and after a round', async () => {
  const gameId = '1970371754463465473';
  const player = await loadPlayer({ env: 'test', gameId, gameUserId: '000123', gameUserName: '玩家 + A' });
  await player.report();
  await player.command({ gameRound: 'other-frame' }, {});
  await player.command({ gameRound: 7 });
  await player.report();
  await player.command({ site: 'demo1', view: 'fwh', gameRound: '000007' });
  await player.command({ muted: '0' });
  await player.report();
  await player.command({ gameRound: '' });
  await player.report();

  assert.equal(player.playbackStarts(), 1);
  assert.deepEqual(player.hostEvents.map(event => event.type), ['onSuccess', 'abrplayer:ready', 'onMute', 'onMute']);
  assert.ok(player.hostEvents.every(event => event.source === 'abrplayer' && !('gameUserId' in event)));
  assert.equal(player.hostEvents.at(-1).muted, false);
  assert.deepEqual(player.stats.map(({ body }) => body.gameRound), [
    '', '', '', '', '', '', '000007', '000007', '000007', '', '', ''
  ]);
  for (const { body } of player.stats) {
    assert.equal(body.reporter, 'abrplayer.js');
    assert.equal(body.gameTypeId, gameId);
    assert.equal(body.gameUserId, '000123');
    assert.equal(body.gameUserName, '玩家 + A');
    assert.equal(body.streamName, 'live/demo1-fwh_standard');
    assert.equal(body.cdnName, 'video.example');
    assert.ok(!JSON.stringify(body).includes('signature'));
  }
});

for (const [env, baseUrl] of [
  ['test', 'https://stat-test.example.com'],
  [' UAT ', 'https://stat-uat.example.com'],
  ['staging', 'https://stat-stag.example.com'],
  ['stag', 'https://stat-stag.example.com'],
  ['prod', 'https://stat.example.com']
]) {
  test(`iframe env=${env.trim()} directs all three StatAPI reports without a config request`, async () => {
    const player = await loadPlayer({ env, gameUserId: '123' });
    await player.report();
    assert.deepEqual(player.stats.map(({ url }) => url), statPaths.map(path => baseUrl + path));
    assert.ok(!player.requests.some(({ url }) => url === '/api/settings/app-env'));
  });
}

test('missing and blank env send all reports to prod without querying app-env', async () => {
  for (const params of [{}, { env: '' }, { env: '   ' }]) {
    const player = await loadPlayer(params);
    await player.report();
    assert.ok(!player.requests.some(({ url }) => url === '/api/settings/app-env'));
    assert.deepEqual(player.stats.map(({ url }) => url), statPaths.map(path => 'https://stat.example.com' + path));
    assert.ok(player.stats.every(({ body }) => body.gameUserId === '000000'));
  }
});

test('missing and blank gameId omit gameTypeId from all three reports', async () => {
  for (const params of [{}, { gameId: '' }, { gameId: '   ' }]) {
    const player = await loadPlayer({ ...params, env: 'test', gameUserId: '123' });
    await player.report();
    assert.equal(player.playbackStarts(), 1);
    assert.deepEqual(player.stats.map(({ url }) => new URL(url).pathname), statPaths);
    assert.ok(player.stats.every(({ body }) => !Object.hasOwn(body, 'gameTypeId')));
  }
});

test('an unsupported env skips reporting and leaves playback available', async () => {
  const player = await loadPlayer({ env: 'unknown', gameUserId: '123' });
  await player.report();
  assert.equal(player.playbackStarts(), 1);
  assert.deepEqual(player.stats, []);
});

test('direct playback reports all events when the URL includes a user ID', async () => {
  const player = await loadPlayer({ embedded: '0', env: 'uat', gameUserId: '000123' }, { iframe: false });
  await player.report();
  assert.equal(player.playbackStarts(), 1);
  assert.deepEqual(player.hostEvents, []);
  assert.deepEqual(player.stats.map(({ url }) => url), statPaths.map(path => 'https://stat-uat.example.com' + path));
  assert.ok(player.stats.every(({ body }) => body.gameUserId === '000123' && body.gameRound === ''));
});

test('missing and blank gameUserId report all events with the fixed anonymous ID', async () => {
  const iframe = await loadPlayer({ env: 'uat' });
  const direct = await loadPlayer({ embedded: '0', env: 'uat', gameUserId: '   ' }, { iframe: false });
  for (const player of [iframe, direct]) {
    await player.report();
    assert.deepEqual(player.stats.map(({ url }) => new URL(url).pathname), statPaths);
    assert.ok(player.stats.every(({ body }) => body.gameUserId === '000000' && body.reporter === 'abrplayer.js'));
  }
});

test('vendored pplayer bundle exports the SDK expected by the PPCDN wrapper', async () => {
  const sdkUrl = pathToFileURL(join(playerRoot, 'js/ppcdn/pplayer-sdk.js'));
  const sdk = await import(sdkUrl.href);
  assert.equal(sdk.default, sdk.PPPlayer);
  assert.equal(typeof sdk.PPPlayer.create, 'function');
  for (const method of ['play', 'mute', 'unmute', 'get_state', 'switch_quality', 'show_statistics']) {
    assert.equal(typeof sdk.PPPlayer.prototype[method], 'function', method);
  }
});

test('an autoplay block detected after the result timeout still delivers success to the host', async () => {
  const player = await loadPlayer({ env: 'test' });
  const before = player.hostEvents.length;

  player.run(`
    beginPlayAttempt('load');
    notifyPlayFailure({ reason: 'timeout' });
    notifyAutoplayBlocked({ stream: 'demo1-fwh_standard' });
  `);

  const events = player.hostEvents.slice(before).filter(event =>
    ['onError', 'onAutoplayBlocked', 'onSuccess'].includes(event.type));
  assert.deepEqual(events.map(event => event.type), ['onError', 'onAutoplayBlocked', 'onSuccess']);
  const success = events.at(-1);
  assert.equal(success.source, 'abrplayer');
  assert.equal(success.autoplayBlocked, true);
  assert.equal(success.playbackStarted, false);
  assert.equal(success.recovered, true);
});

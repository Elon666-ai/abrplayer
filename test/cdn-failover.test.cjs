const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

async function openPlayer(t, { query = '', cookie = '' } = {}) {
  const starts = [];
  const events = [];
  const cookies = [];
  const cdnLogs = [];
  const listeners = new Map();
  const buttons = new Map();
  const document = {
    get cookie() { return cookie; },
    set cookie(value) { cookies.push(value); },
    addEventListener(type, callback) { listeners.set(type, callback); },
    documentElement: { classList: { add() {} } },
    body: { classList: { add() {} }, setAttribute() {} },
    getElementById: () => null
  };
  const context = vm.createContext({
    document,
    window: { parent: { postMessage: message => events.push(message) }, location: { search: '?embedded=1&autoplay=1' + query }, addEventListener() {} },
    $: selector => ({
      on(type, handler) { if (type === 'click') buttons.set(selector, handler); },
      hide() {},
      empty() {}
    }),
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    console: {
      log(message) { if (message.startsWith('[CDN] Selected ')) cdnLogs.push(message); },
      warn() {},
      error() {}
    },
    currentSiteName: 'studio_demo1',
    playerMuted: true,
    autoSelectActive: false,
    monitorTimer: null,
    startPlayTime: 0,
    currentWebrtcUrl: null,
    destroyPlayer() {},
    recordStart: line => starts.push(line)
  });
  const run = code => vm.runInContext(code, context);
  for (const script of ['utils.js', 'main.js']) {
    const file = join(__dirname, '../abrplayer/js/v3', script);
    vm.runInContext(readFileSync(file, 'utf8'), context, { filename: file });
  }
  run(`
    const livePreview = { start() {}, stop() {} };
    initRecordDurationConfig = () => {};
    populateStreamSelect = async () => {};
    freezeLastFrame = () => {};
    clearCanvas = () => {};
    unfreezeLastFrame = () => {};
    selectedQualityLevel = () => 'auto';
    updateAutoWebrtcUrlPreview = () => {};
    startSiteAbr = async () => { beginPlayAttempt(); recordStart('tencent'); };
    startPpcdnQuality = async () => { beginPlayAttempt(); recordStart('ppcdn'); };
  `);
  await listeners.get('DOMContentLoaded')();
  return {
    starts,
    events,
    cookies,
    cdnLogs,
    run,
    stop: () => buttons.get('#stopPlay')(),
    fail() { return run("notifyPlayFailure({ reason: 'play-failed' })"); },
    succeed() { return run("notifyPlaySuccess({ resolution: '1280x720' })"); }
  };
}

const resultEvents = player => player.events.filter(event => ['onSuccess', 'onError'].includes(event.type));

test('PPCDN falls back to Tencent and only a successful line is remembered for eight hours', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const player = await openPlayer(t);
  assert.deepEqual(player.starts, ['ppcdn']);
  assert.deepEqual(player.cdnLogs, ['[CDN] Selected ppcdn (mode=auto)']);
  const requestId = player.run('activePlayRequestId');
  await player.fail();
  assert.deepEqual(player.starts, ['ppcdn', 'tencent']);
  assert.deepEqual(player.cdnLogs, ['[CDN] Selected ppcdn (mode=auto)', '[CDN] Selected tencent (mode=auto)']);
  assert.deepEqual(resultEvents(player), []);
  assert.ok(!player.cookies.some(cookie => cookie.startsWith('phil_preferred_cdn=')));
  player.succeed();
  assert.deepEqual(resultEvents(player).map(({ cdn, requestId: id }) => [cdn, id]), [['tencent', requestId]]);
  const cookie = player.cookies.find(value => value.startsWith('phil_preferred_cdn=tencent;'));
  assert.equal(new Date(cookie.match(/expires=([^;]+)/)[1]).getTime() - Date.now(), 8 * 60 * 60 * 1000);

  const refreshed = await openPlayer(t, { cookie: 'phil_preferred_cdn=tencent' });
  assert.deepEqual(refreshed.starts, ['tencent']);
  assert.deepEqual(refreshed.cdnLogs, ['[CDN] Selected tencent (mode=auto)']);
  await refreshed.fail();
  refreshed.succeed();
  assert.deepEqual(refreshed.starts, ['tencent', 'ppcdn']);
  assert.ok(refreshed.cookies.some(value => value.startsWith('phil_preferred_cdn=ppcdn;')));
});

test('after both lines fail retry waits ninety seconds and restarts PPCDN', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const player = await openPlayer(t, { cookie: 'phil_preferred_cdn=ppcdn' });
  await player.fail();
  player.fail();
  assert.deepEqual(player.starts, ['ppcdn', 'tencent']);
  assert.deepEqual(resultEvents(player).map(event => event.type), ['onError']);
  t.mock.timers.tick(89999);
  assert.equal(player.starts.length, 2);
  t.mock.timers.tick(1);
  assert.deepEqual(player.starts, ['ppcdn', 'tencent', 'ppcdn']);
  await player.fail();
  assert.equal(player.starts.at(-1), 'tencent');
});

test('a silent startup times out and stopping cancels a pending recovery', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const player = await openPlayer(t);
  t.mock.timers.tick(30000);
  await Promise.resolve();
  assert.deepEqual(player.starts, ['ppcdn', 'tencent']);
  player.fail();
  player.stop();
  t.mock.timers.tick(90000);
  assert.deepEqual(player.starts, ['ppcdn', 'tencent']);
});

test('a pinned CDN does not fail over, and an autoplay block does not change preference', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pinned = await openPlayer(t, { query: '&cdn=ppcdn' });
  await pinned.fail();
  t.mock.timers.tick(90000);
  assert.deepEqual(pinned.starts, ['ppcdn']);
  assert.deepEqual(resultEvents(pinned).map(event => event.type), ['onError']);

  const automatic = await openPlayer(t);
  automatic.run('notifyAutoplayBlocked({})');
  t.mock.timers.tick(90000);
  assert.deepEqual(automatic.starts, ['ppcdn']);
  assert.ok(!automatic.cookies.some(value => value.startsWith('phil_preferred_cdn=')));
  automatic.succeed();
  assert.ok(automatic.cookies.some(value => value.startsWith('phil_preferred_cdn=ppcdn;')));
  assert.equal(resultEvents(automatic).length, 1);
});

test('HTTP-FLV uses the Tencent signer and the configured PPCDN playback URL', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const player = await openPlayer(t);
  assert.equal(player.run('currentEmbedState().protocol'), 'webrtc');
  player.run(`
    const signedRequests = [];
    const manualPath = { value: 'live/table-test' };
    document.getElementById = id => id === 'manual-path' ? manualPath : null;
    selectedManualQualityLevel = () => 'high';
    window.__abrLevelUrls = { standard: 'webrtc://tencent.example/live/configured_standard' };
    getTencentHttpStreamUrl = async (selection, protocol) => {
      signedRequests.push(selection);
      return 'https://tencent.example/live/signed.' + (protocol === 'hls' ? 'm3u8' : 'flv') + '?txSecret=token';
    };
    window.PpcdnPlayer = { resolveHttpStreamUrl: async (stream, protocol) =>
      'https://ppcdn.example/account/' + stream + '/h264.' + (protocol === 'hls' ? 'm3u8' : 'flv') + '?txTime=123&txSecret=abc'
    };
  `);
  player.run("pageCdnLine = 'tencent'");
  const autoTencent = await player.run("resolveHttpStreamSource(false, 'http-flv')");
  assert.equal(autoTencent.stream, 'configured_standard');
  assert.equal(autoTencent.url, 'https://tencent.example/live/signed.flv?txSecret=token');
  await player.run("resolveHttpStreamSource(true, 'http-flv')");
  assert.deepEqual(JSON.parse(player.run('JSON.stringify(signedRequests)')), [
    { stream: 'configured_standard' }, { path: 'live/table-test_high' },
  ]);
  const autoHls = await player.run("resolveHttpStreamSource(false, 'hls')");
  assert.equal(autoHls.url, 'https://tencent.example/live/signed.m3u8?txSecret=token');
  assert.equal(autoHls.quality, 'auto');
  assert.match(autoHls.stream, /_httpflvabr$/);
  assert.deepEqual(JSON.parse(player.run('JSON.stringify(signedRequests.at(-1))')), { stream: autoHls.stream });
  player.run("pageCdnLine = 'ppcdn'");
  const autoPpcdn = await player.run("resolveHttpStreamSource(false, 'http-flv')");
  assert.equal(autoPpcdn.url, `https://ppcdn.example/account/${autoPpcdn.stream}/h264.flv?txTime=123&txSecret=abc`);
  const manualPpcdn = await player.run("resolveHttpStreamSource(true, 'http-flv')");
  assert.equal(manualPpcdn.url, 'https://ppcdn.example/account/table-test/h264.flv?txTime=123&txSecret=abc');
  assert.equal((await player.run("resolveHttpStreamSource(true, 'hls')")).url,
    'https://ppcdn.example/account/table-test/h264.m3u8?txTime=123&txSecret=abc');
  player.run("manualPath.value = 'https://edge.example/live/direct.flv?token=test'");
  assert.equal((await player.run("resolveHttpStreamSource(true, 'http-flv')")).url, 'https://edge.example/live/direct.flv?token=test');
});

function openPpcdnHttpStream(linkResponses) {
  const source = readFileSync(join(__dirname, '../abrplayer/js/ppcdn/ppcdn.js'), 'utf8');
  const requests = [];
  const context = vm.createContext({
    window: {}, document: {}, URL,
    async fetch(url, options) {
      const path = new URL(url, 'https://player.example').pathname;
      const body = options.body ? JSON.parse(options.body) : null;
      requests.push({ path, body, authorization: options.headers.Authorization });
      if (path === '/api/play/ppcdn-config') {
        return { ok: true, json: async () => ({ code: 0, data: { ppcenter: 'https://api.example', appId: 'demo' } }) };
      }
      const reply = linkResponses.shift();
      assert.equal(path, reply.path);
      return { ok: (reply.status || 200) === 200, status: reply.status || 200, json: async () => reply.data };
    }
  });
  vm.runInContext(source, context);
  return { requests, resolve: (stream, protocol = 'http-flv') => context.window.PpcdnPlayer.resolveHttpStreamUrl(stream, protocol) };
}

const signedBase = 'https://edge.example/demo/test%20stream?txTime=ABC&txSecret=a%2Bb%2Fc&other=%20';
const signedFlv = 'https://edge.example/demo/test%20stream/h264.flv?txTime=ABC&txSecret=a%2Bb%2Fc&other=%20';

test('PPCDN builds signed HTTP-FLV and HLS URLs from one concurrent edge decision', async () => {
  const ppcdn = openPpcdnHttpStream([
    { path: '/v1/play/link', data: { decision: { edgeStreamUrl: signedBase } } },
  ]);
  assert.deepEqual(await Promise.all([ppcdn.resolve('test stream'), ppcdn.resolve('test stream', 'hls')]),
    [signedFlv, signedFlv.replace('h264.flv', 'h264.m3u8')]);
  assert.deepEqual(ppcdn.requests.slice(1), [{
    path: '/v1/play/link', body: { appId: 'demo', streamName: 'test stream', decision: { codec: 'h264', preferP2P: false } },
    authorization: undefined,
  }]);
});

test('PPCDN obtains an edge decision from play requests after a token-only link', async () => {
  const ppcdn = openPpcdnHttpStream([
    { path: '/v1/play/link', status: 503, data: { code: 'no_edge_available' } },
    { path: '/v1/play/link', data: { txTime: 'viewer-time', txSecret: 'viewer-token' } },
    { path: '/v1/play/requests', data: { edgeStreamUrl: signedBase } },
  ]);
  assert.equal(await ppcdn.resolve('test stream'), signedFlv);
  assert.deepEqual(ppcdn.requests[2].body, { appId: 'demo', streamName: 'test stream' });
  const { body, authorization } = ppcdn.requests[3];
  assert.equal(authorization, 'Bearer demo:viewer-time:viewer-token');
  assert.equal(body.streamName, 'test stream');
  assert.equal(body.codec, 'h264');
  assert.deepEqual(body.capabilities, ['whep']);
  assert.ok(body.clientId);
});

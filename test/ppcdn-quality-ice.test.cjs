const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const sdk = readFileSync(join(__dirname, '../abrplayer/js/ppcdn/pplayer-sdk.js'), 'utf8');

function readSection(start, end) {
    const from = sdk.indexOf(start);
    const to = sdk.indexOf(end, from);
    assert.ok(from >= 0 && to > from, `missing section ${start} .. ${end}`);
    return sdk.slice(from, to);
}

const heightConstant = sdk.match(/const ICE_TCP_MIN_HEIGHT = \d+;/)[0];

function transportPolicy(search = '', storage = new Map()) {
    return runInNewContext(`
        ${heightConstant}
        ${readSection('function requestedInitialHeight(', '// Picks the codec from local decode capability')}
        ({ iceTransportForQuality, resolveSessionIceTransport, qualityHeight, withInitialHeight, rememberedAutoHeight, withPlatformStartupHeight });
    `, {
        URL, URLSearchParams,
        console: { log() {}, warn() {} },
        window: { location: { search } },
        localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    });
}

test('the requested layer height selects the ICE transport', () => {
    const policy = transportPolicy();
    assert.equal(policy.iceTransportForQuality('1440p'), 'tcp');
    assert.equal(policy.iceTransportForQuality('1080p'), 'tcp');
    assert.equal(policy.iceTransportForQuality('1080'), 'tcp');
    assert.equal(policy.iceTransportForQuality('720p'), 'tcp');
    assert.equal(policy.iceTransportForQuality('720'), 'tcp');
    assert.equal(policy.iceTransportForQuality('360p'), 'udp');
    assert.equal(policy.iceTransportForQuality('480p'), 'udp');
    for (const unknown of ['auto', 'abr', '-1', 'original', 'high', '7', '']) {
        assert.equal(policy.iceTransportForQuality(unknown), null, unknown);
    }
});

test('play binds ICE to the pinned layer or initialHeight, ignoring conflicting overrides', () => {
    assert.equal(transportPolicy().resolveSessionIceTransport({ quality: '720p' }), 'tcp');
    assert.equal(transportPolicy().resolveSessionIceTransport({ quality: '480p' }), 'udp');
    assert.equal(transportPolicy().resolveSessionIceTransport({ iceTransport: 'udp', quality: '1080p' }), 'tcp');
    assert.equal(transportPolicy().resolveSessionIceTransport({ iceTransport: 'tcp', quality: '360p' }), 'udp');
    assert.equal(transportPolicy().resolveSessionIceTransport({}), 'tcp');
    assert.equal(transportPolicy().resolveSessionIceTransport({ quality: 'auto' }), 'tcp');

    assert.equal(transportPolicy('?initialHeight=1080').resolveSessionIceTransport({}), 'tcp');
    assert.equal(transportPolicy('?initialHeight=720').resolveSessionIceTransport({}), 'tcp');
    assert.equal(transportPolicy('?initialHeight=360').resolveSessionIceTransport({}), 'udp');

    // A WHEP URL's own initialHeight is honoured before the page query.
    const whep = 'https://edge.example/app/main/whep?initialHeight=1080';
    assert.equal(transportPolicy().resolveSessionIceTransport({}, whep), 'tcp');
    const policy = transportPolicy();
    const lower = policy.withInitialHeight(whep, policy.qualityHeight('360p'));
    assert.equal(new URL(lower).searchParams.get('initialHeight'), '360');
    assert.equal(policy.resolveSessionIceTransport({ quality: '360p' }, lower), 'udp');
});

test('a requested transport skips the startup UDP/TCP race', () => {
    const source = readSection('function negotiateAndConnect(', '// mmx only accepts the ABR control WebSocket');
    assert.match(source, /const requestedTransport = platform \? resolveSessionIceTransport\(sdkLastPlayOptions, url\) : null;/);
    assert.match(source, /platform && !rememberedTransport && !requestedTransport \? createEdgeTransportRace\(url, generation\) : null/);
    assert.match(source, /createReader\(race \? 'udp' : requestedTransport \|\| rememberedTransport \|\| undefined\)/);
    assert.match(source, /if \(race\) createReader\('tcp'\);/);
});

function switchPolicy() {
    const attempts = [];
    const abrEngine = {
        isAutoMode: true,
        currentTrackId: 7,
        audioTrackId: 1,
        videoTrackIds: [3, 7],
        layerSettledAt: 0,
        trackRegistry: {
            1: { id: 1, type: 'audio' },
            3: { id: 3, type: 'video', width: 640, height: 360 },
            7: { id: 7, type: 'video', width: 1280, height: 720 },
            8: { id: 8, type: 'video', width: 1080, height: 1920 },
        },
    };
    const reader = {
        conf: { platform: true },
        pc: { connectionState: 'connected' },
        restartWithTransport(transport, height) {
            this.layerIcePreference = transport;
            attempts.push([transport, height]);
            return true;
        },
    };
    const sandbox = {
        abrEngine,
        reader,
        activePlaybackPath: reader,
        ICE_TCP_MIN_HEIGHT: Number(/\d+/.exec(heightConstant)[0]),
        console: { warn() {} },
    };
    const context = runInNewContext(`
        ${readSection('function iceTransportForLayerHeight(', 'function iceTransportForQuality(')}
        ${readSection('function trackShortSide(', 'function retryStartupOverTcp(')}
        applyQualityIceTransport;
    `, sandbox);

    return { pick: context, attempts, reader };
}

test('crossing the 720p boundary changes transport in either direction', () => {
    const { pick, attempts } = switchPolicy();
    assert.equal(pick(7), true);
    assert.equal(pick(8), false);
    assert.equal(pick(3), true);
    assert.equal(pick(7), true);
    assert.deepEqual(attempts, [['tcp', 720], ['udp', 360], ['tcp', 720]]);
});

test('platform Auto starts between 720p and 1080p without capping manual quality', () => {
    const url = 'https://edge.example/app/main/whep?txTime=1';
    const policy = transportPolicy();
    const height = (p, target = url, quality = 'auto') => {
        const startup = p.withPlatformStartupHeight(target, quality);
        assert.equal(new URL(startup).searchParams.get('txTime'), '1');
        return Number(new URL(startup).searchParams.get('initialHeight'));
    };
    assert.equal(height(policy), 720);
    for (const [remembered, expected] of [[360, 720], [900, 900], [1440, 1080]]) {
        policy.rememberedAutoHeight(url, remembered);
        assert.equal(height(policy), expected);
    }
    assert.equal(height(transportPolicy('?initialHeight=1440')), 1080);
    assert.equal(height(transportPolicy('?initialHeight=1440'), `${url}&initialHeight=360`), 720);
    assert.equal(height(policy, url, '360p'), 360);
    assert.equal(height(policy, url, '1440p'), 1440);
});

test('a layer within the current transport band does not renegotiate', () => {
    const { pick, attempts, reader } = switchPolicy();
    reader.layerIcePreference = 'tcp';
    assert.equal(pick(7), false);
    assert.equal(pick(8), false);
    assert.deepEqual(attempts, []);
});

test('transport trials and unconnected peers are left alone', () => {
    const { pick, attempts, reader } = switchPolicy();
    reader.conf.transportTrial = 'udp';
    assert.equal(pick(7), false);
    reader.conf.transportTrial = null;
    reader.pc.connectionState = 'connecting';
    assert.equal(pick(7), false);
    assert.deepEqual(attempts, []);
});

test('remembered auto quality is scoped to the stream, not its signed URL', () => {
    const policy = transportPolicy();
    const url = 'https://edge.example/app/stream/h264/whep?txTime=1';
    assert.equal(policy.rememberedAutoHeight(url), 0);
    policy.rememberedAutoHeight(url, 360);
    const height = policy.rememberedAutoHeight(url.replace('=1', '=2'));
    assert.equal(height, 360);
    assert.equal(policy.resolveSessionIceTransport({}, policy.withInitialHeight(url, height)), 'udp');
    assert.equal(policy.rememberedAutoHeight(url.replace('/stream/', '/other/')), 0);
});

test('audio-only moves from TCP to UDP and shares UDP with low video', () => {
    const { pick, attempts } = switchPolicy();
    assert.equal(pick(7), true);
    assert.equal(pick(1), true);
    assert.equal(pick(3), false);
    assert.deepEqual(attempts, [['tcp', 720], ['udp', 360]]);
});

test('an Edge switch to 360p restarts over UDP without a client downgrade request', () => {
    const { pick, attempts, reader } = switchPolicy();
    reader.layerIcePreference = 'tcp';
    const abrEngine = {
        currentTrackId: 7,
        trackRegistry: { 3: { type: 'video', width: 640, height: 360 } },
        notifyLayerSwitched(id) { this.currentTrackId = id; },
        upgradeTrial: null, upgradeBackoffUntil: 0, upgradeBackoffMs: 90000,
    };
    const onSwitch = runInNewContext(`
        let previousTrackType = 'video';
        const callbacks = {
            ${readSection('onLayerSwitched: (id) => {', '// Pause video on audio-only to save bandwidth')}
            },
        };
        callbacks.onLayerSwitched;
    `, {
        console: { log() {} }, abrEngine, reader, heavyLagAudio: null, videoPaused: false,
        applyQualityIceTransport: pick, completeAbrTelemetry() {}, ABR_REASON_AUTO_BANDWIDTH: 'auto_bandwidth',
    });
    onSwitch(3);
    assert.deepEqual(attempts, [['udp', 360]]);
    assert.equal(reader.pendingLayerAfterTransportSwitch.trackId, 3);
    onSwitch(3);
    assert.equal(attempts.length, 1);
});

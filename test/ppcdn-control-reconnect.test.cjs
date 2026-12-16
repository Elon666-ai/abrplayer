const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const sdk = readFileSync(join(__dirname, '../abrplayer/js/ppcdn/pplayer-sdk.js'), 'utf8');

function fixture() {
    const sockets = [];
    const timers = new Map();
    let time = 0;
    let id = 0;
    const schedule = (callback, delay) => { timers.set(++id, { callback, delay }); return id; };
    const clear = key => timers.delete(key);
    class Socket {
        static OPEN = 1;
        constructor(url) { this.url = url; sockets.push(this); }
        open() { this.readyState = 1; this.onopen(); }
        send() {}
        receive(type, data) { this.onmessage({ data: JSON.stringify({ type, data }) }); }
        close() { this.readyState = 3; this.onclose?.({ code: 1006 }); }
    }
    const start = sdk.indexOf('const CONTROL_WS_RETRY_BASE_MS');
    const end = sdk.indexOf('const STREAM_GONE_MAX_404', start);
    const Client = runInNewContext(sdk.slice(start, end) + '\nMMXControlClient;', {
        URL, WebSocket: Socket, Date: { now: () => time },
        setTimeout: schedule, setInterval: schedule, clearTimeout: clear, clearInterval: clear,
        jitteredDelay: ms => ms, playbackDebugLog() {}, console: { warn() {}, error() {} },
    });
    const events = [];
    const client = new Client('https://[2001:db8::1]:8443/app/stream/whep', 'one', {
        onConnected: () => events.push('connected'), onDisconnected: () => events.push('disconnected'),
    });
    return { client, sockets, events, timers, advance(ms) { time += ms; }, fire(delay) {
        const entry = [...timers].find(([, timer]) => timer.delay === delay);
        assert.ok(entry, `missing timer ${delay}`);
        timers.delete(entry[0]);
        entry[1].callback();
    } };
}

test('failed reconnects do not give up and a fresh track snapshot restores readiness', () => {
    const f = fixture();
    const first = f.sockets[0];
    assert.match(first.url, /^wss:\/\/\[2001:db8::1\]:8443\//);
    first.open();
    assert.equal(f.client.ready, false);
    first.receive('TRACKS_INFO', { tracks: [], active_track_id: 2 });
    assert.equal(f.client.ready, true);
    first.close();
    for (const delay of [1000, 2000, 4000, 8000, 15000]) {
        f.fire(delay);
        f.sockets.at(-1).close();
    }
    f.fire(15000);
    const recovered = f.sockets.at(-1);
    recovered.open();
    recovered.receive('TRACKS_INFO', { tracks: [], active_track_id: 1 });
    assert.equal(f.client.ready, true);
    first.close();
    assert.equal(f.client.ws, recovered);
    recovered.close();
    assert.ok([...f.timers.values()].some(timer => timer.delay === 1000));
    f.client.close();
    assert.equal(f.timers.size, 0);
    assert.equal(f.events.filter(event => event === 'connected').length, 2);
});

test('a silent handshake or half-open control socket is retried', () => {
    const f = fixture();
    f.fire(15000);
    f.fire(1000);
    const second = f.sockets.at(-1);
    second.open();
    second.receive('TRACKS_INFO', []);
    f.advance(46000);
    f.fire(10000);
    assert.equal(f.client.ready, false);
    f.fire(1000);
    assert.equal(f.sockets.length, 3);
});

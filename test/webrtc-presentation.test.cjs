const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../abrplayer/js/v3/webrtc-presentation.js'), 'utf8');

function openPresentation({ withAudio = false, processorError = false } = {}) {
    let now = 0;
    let nextAnimation = 0;
    const animations = new Map();
    const processors = [];
    const painted = [];
    const unavailable = [];
    const canvas = {
        getContext: () => ({ drawImage: frame => painted.push({ id: frame.id, now }) }),
        setAttribute() {},
        remove() { this.parentElement = null; },
    };
    const document = Object.assign(new EventTarget(), { hidden: false, createElement: () => canvas });
    const stream = Object.assign(new EventTarget(), {
        getVideoTracks: () => [track],
        getAudioTracks: () => withAudio ? [{ kind: 'audio', muted: true }] : [],
    });
    const video = Object.assign(new EventTarget(), {
        paused: false,
        parentElement: {},
        srcObject: stream,
        after(element) { element.parentElement = this.parentElement; },
    });
    let track = { readyState: 'live' };
    const window = {};
    vm.runInNewContext(source, {
        window, document, AbortController, console: { log() {}, warn() {} },
        performance: { now: () => now },
        requestAnimationFrame(callback) {
            const id = ++nextAnimation;
            animations.set(id, callback);
            return id;
        },
        cancelAnimationFrame: id => animations.delete(id),
        MediaStreamTrackProcessor: class {
            constructor({ track }) {
                if (processorError) throw new Error('track processor unavailable');
                const processor = { track, cancelled: false };
                this.readable = new ReadableStream({
                    start(controller) { processor.controller = controller; },
                    cancel() { processor.cancelled = true; },
                });
                processors.push(processor);
            }
        },
    });
    const presentation = window.WebRtcPresentation;
    presentation.attach(video, {
        onCanvasUnavailable: error => unavailable.push(error),
    });
    return {
        canvas, painted, processors, presentation, video, unavailable,
        setHidden(hidden) {
            document.hidden = hidden;
            document.dispatchEvent(new Event('visibilitychange'));
        },
        setAudio(present) {
            withAudio = present;
            stream.dispatchEvent(new Event(present ? 'addtrack' : 'removetrack'));
        },
        replaceTrack() { track = { readyState: 'live' }; video.dispatchEvent(new Event('loadedmetadata')); },
        async push(id, at = now) {
            now = at;
            const frame = {
                id, timestamp: id * 33333, displayWidth: 1920, displayHeight: 1080, closed: false,
                close() { assert.equal(this.closed, false); this.closed = true; },
            };
            processors.at(-1).controller.enqueue(frame);
            await new Promise(setImmediate);
            return frame;
        },
        tick(at) {
            now = at;
            const pending = [...animations];
            animations.clear();
            for (const [, callback] of pending) callback(now);
        },
    };
}

test('WebRTC presentation drains bursty input at 30 FPS on a 60 Hz display', async () => {
    const playback = openPresentation();
    for (let index = 0; index < 60; index++) {
        const at = index * 100;
        await playback.push(index * 3 + 1, at);
        await playback.push(index * 3 + 2, at);
        await playback.push(index * 3 + 3, at);
        for (let tick = 0; tick < 6; tick++) playback.tick(at + tick * (100 / 6));
    }
    assert.equal(playback.painted.length, 178);
    assert.deepEqual(playback.painted.slice(0, 3).map(frame => frame.id), [1, 2, 3]);
    for (let index = 1; index < playback.painted.length; index++) {
        assert.ok(Math.abs(playback.painted[index].now - playback.painted[index - 1].now - 100 / 3) < 0.01);
    }
    playback.presentation.detach();
});

test('WebRTC with an audio track uses native synchronous playback regardless of mute', async () => {
    const playback = openPresentation({ withAudio: true });
    assert.equal(playback.processors.length, 0);
    assert.equal(playback.canvas.hidden, true);

    playback.setAudio(false);
    const first = await playback.push(1);
    playback.tick(67);
    assert.equal(first.closed, true);
    assert.equal(playback.canvas.hidden, false);
    const queued = await playback.push(2);

    playback.setAudio(true);
    assert.equal(queued.closed, true);
    assert.equal(playback.processors[0].cancelled, true);
    assert.equal(playback.canvas.hidden, true);
    playback.tick(100);
    assert.deepEqual(playback.painted.map(sample => sample.id), [1]);
    playback.presentation.detach();
    playback.setAudio(false);
    assert.equal(playback.processors.length, 1);
});

test('forced canvas presentation renders while native playback is paused, even with audio', async () => {
    const playback = openPresentation({ withAudio: true });
    assert.equal(playback.processors.length, 0);
    playback.video.paused = true;

    assert.equal(playback.presentation.forceCanvas(playback.video), true);
    assert.equal(playback.presentation.isCanvasForced(playback.video), true);
    assert.equal(playback.processors.length, 1);

    const frame = await playback.push(1);
    playback.tick(67);
    assert.equal(frame.closed, true);
    assert.equal(playback.canvas.hidden, false);
    assert.equal(playback.presentation.getPresentedFrames(playback.video), 1);
    assert.deepEqual(playback.painted.map(sample => sample.id), [1]);

    assert.equal(playback.presentation.releaseCanvas(playback.video), false);
    assert.equal(playback.presentation.isCanvasForced(playback.video), false);
    assert.equal(playback.processors[0].cancelled, true);
    assert.equal(playback.canvas.hidden, true);
    playback.tick(200);
    assert.deepEqual(playback.painted.map(sample => sample.id), [1]);
    playback.presentation.detach();
});

test('a forced canvas fallback reports when decoded-frame access is unavailable', () => {
    const playback = openPresentation({ withAudio: true, processorError: true });
    playback.video.paused = true;
    assert.equal(playback.presentation.forceCanvas(playback.video), false);
    assert.equal(playback.unavailable.length, 1);
    playback.presentation.detach();
});

test('WebRTC presentation bounds its queue and releases frames on hide, track change and stop', async () => {
    const playback = openPresentation();
    const frames = [];
    for (let id = 1; id <= 8; id++) frames.push(await playback.push(id));
    assert.ok(frames.slice(0, 3).every(frame => frame.closed));
    playback.tick(67);
    assert.deepEqual(playback.painted.map(frame => frame.id), [4]);
    playback.tick(500);
    assert.deepEqual(playback.painted.map(frame => frame.id), [4]);
    assert.ok(frames.every(frame => frame.closed));
    const beforeHide = await playback.push(9);
    playback.setHidden(true);
    assert.equal(beforeHide.closed, true);
    assert.equal(playback.canvas.hidden, true);
    assert.equal(playback.processors[0].cancelled, true);
    playback.setHidden(false);
    const beforeSwitch = await playback.push(10);
    playback.replaceTrack();
    assert.equal(beforeSwitch.closed, true);
    assert.equal(playback.processors[1].cancelled, true);
    const beforeStop = await playback.push(11);
    playback.presentation.detach(playback.video);
    assert.equal(beforeStop.closed, true);
    assert.equal(playback.processors[2].cancelled, true);
    assert.equal(playback.canvas.parentElement, null);
});

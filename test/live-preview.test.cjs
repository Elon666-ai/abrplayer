const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const previewScript = readFileSync(join(__dirname, '../abrplayer/js/v3/live-preview.js'), 'utf8');
const previewURL = '/api/play/live-preview.jpg?site=studio_demo1&view=fwh';

function loadPreview(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = [];
  const eventHandlers = new Map();
  const addEventListener = (type, handler) => eventHandlers.set(type, handler);
  const panel = {
    hidden: true,
    querySelector: () => null,
    parentElement: { addEventListener }
  };
  const document = {
    hidden: false,
    addEventListener,
    getElementById: () => panel
  };
  const preview = vm.runInNewContext(previewScript + '\nlivePreview;', {
    document,
    window: { addEventListener },
    URLSearchParams,
    AbortController,
    performance,
    setTimeout,
    clearTimeout,
    fetch(url, options) {
      requests.push({ url, signal: options.signal });
      return new Promise(resolve => {
        options.signal.addEventListener('abort', () => resolve({ ok: false }), { once: true });
      });
    }
  });

  return {
    preview,
    requests,
    playFrame() {
      eventHandlers.get('playing')({
        target: { tagName: 'VIDEO', paused: false, readyState: 2, videoWidth: 1920, getClientRects: () => [{}] }
      });
    },
    setHidden(hidden) {
      document.hidden = hidden;
      eventHandlers.get('visibilitychange')();
    }
  };
}

test('quick playback cancels preview before the first request', t => {
  const { preview, requests, playFrame } = loadPreview(t);
  preview.start('studio_demo1', 'fwh');
  t.mock.timers.tick(1999);
  playFrame();
  t.mock.timers.tick(1000);
  assert.deepEqual(requests, []);
});

test('slow playback requests preview after two seconds and cancels on video', t => {
  const { preview, requests, playFrame } = loadPreview(t);
  preview.start('studio_demo1', 'fwh');
  t.mock.timers.tick(1999);
  assert.deepEqual(requests, []);
  t.mock.timers.tick(1);
  assert.deepEqual(requests.map(({ url }) => url), [previewURL]);
  playFrame();
  assert.equal(requests[0].signal.aborted, true);
  t.mock.timers.tick(1000);
  assert.equal(requests.length, 1);
});

test('autoplay blocked starts the pending preview immediately and only once', t => {
  const { preview, requests } = loadPreview(t);
  preview.start('studio_demo1', 'fwh');
  preview.start('studio_demo1', 'fwh', { immediate: true });
  assert.deepEqual(requests.map(({ url }) => url), [previewURL]);
  t.mock.timers.tick(2000);
  assert.equal(requests.length, 1);
  preview.stop();
});

test('changing view replaces the pending preview and stopping cancels it', t => {
  const { preview, requests } = loadPreview(t);
  preview.start('studio_demo1', 'fwh');
  t.mock.timers.tick(1500);
  preview.start('studio_demo1', 'fwv');
  t.mock.timers.tick(500);
  assert.deepEqual(requests, []);
  preview.stop();
  t.mock.timers.tick(2000);
  assert.deepEqual(requests, []);
});

test('visibility changes respect the startup delay and defer requests in the background', t => {
  const { preview, requests, setHidden } = loadPreview(t);
  preview.start('studio_demo1', 'fwh');
  setHidden(true);
  setHidden(false);
  assert.deepEqual(requests, []);
  setHidden(true);
  t.mock.timers.tick(2000);
  assert.deepEqual(requests, []);
  setHidden(false);
  assert.deepEqual(requests.map(({ url }) => url), [previewURL]);
  preview.stop();
});

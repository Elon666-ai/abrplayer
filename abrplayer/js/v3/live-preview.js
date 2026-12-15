// The game can show the current studio even when Safari requires a tap for
// WebRTC. Decode each JPEG offscreen before replacing the previous picture.
const livePreview = (() => {
  const panel = document.getElementById('live-preview');
  const startupDelayMs = 2000;
  const frameIntervalMs = 200;
  let source = '';
  let lastSequence = '';
  let startupTimer = null;
  let nextFrame, expiry, pending;

  function clearImage() {
    if (!panel) return;
    panel.hidden = true;
    panel.querySelector('img')?.remove();
  }

  function pause() {
    clearTimeout(nextFrame);
    clearTimeout(expiry);
    if (pending) pending.abort();
    pending = null;
    clearImage();
  }

  function clearStartupTimer() {
    clearTimeout(startupTimer);
    startupTimer = null;
  }

  async function refresh() {
    if (!source || startupTimer !== null || document.hidden || pending) return;
    const started = performance.now();
    const request = new AbortController();
    pending = request;
    const deadline = setTimeout(() => request.abort(), 10000);
    let objectURL;
    try {
      const headers = lastSequence ? { 'X-Preview-Since': lastSequence } : {};
      const response = await fetch(source, { cache: 'no-store', signal: request.signal, headers });
      if (!response.ok) throw new Error('preview unavailable');
      objectURL = URL.createObjectURL(await response.blob());
      const image = new Image();
      image.alt = '当前直播画面';
      image.src = objectURL;
      await image.decode();
      if (pending !== request || request.signal.aborted) return;
      lastSequence = response.headers.get('X-Preview-Sequence') || '';
      const previous = panel.querySelector('img');
      if (previous) previous.replaceWith(image);
      else panel.prepend(image);
      panel.hidden = false;
      clearTimeout(expiry);
      expiry = setTimeout(clearImage, 1500);
    } catch {
      // A failed refresh must not leave a frozen image labelled as live.
    } finally {
      if (objectURL) URL.revokeObjectURL(objectURL);
      clearTimeout(deadline);
      if (pending === request) {
        pending = null;
        nextFrame = setTimeout(refresh, Math.max(0, frameIntervalMs - (performance.now() - started)));
      }
    }
  }

  document.addEventListener('visibilitychange', () => document.hidden ? pause() : refresh());
  window.addEventListener('pagehide', pause);
  window.addEventListener('pageshow', refresh);
  // A playing event can precede the first video frame. PPCDN may also start
  // after its startup poll has timed out. Cover both cases at the media node.
  function revealVideo(event) {
    const video = event.target;
    if (source && video.tagName === 'VIDEO' && !video.paused && video.readyState >= 2 &&
        video.videoWidth > 0 && video.getClientRects().length) livePreview.stop();
  }
  const stage = panel?.parentElement;
  stage?.addEventListener('playing', revealVideo, true);
  stage?.addEventListener('resize', revealVideo, true);

  return {
    start(site, view, { immediate = false } = {}) {
      if (!panel) return;
      const url = '/api/play/live-preview.jpg?' + new URLSearchParams({ site, view });
      if (source !== url) {
        pause();
        clearStartupTimer();
        source = url;
        lastSequence = '';
      } else if (!immediate || startupTimer === null) {
        return;
      }

      if (immediate) {
        clearStartupTimer();
        refresh();
        return;
      }
      startupTimer = setTimeout(() => {
        startupTimer = null;
        refresh();
      }, startupDelayMs);
    },
    stop() {
      clearStartupTimer();
      source = '';
      lastSequence = '';
      pause();
    }
  };
})();

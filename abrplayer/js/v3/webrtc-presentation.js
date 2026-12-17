window.WebRtcPresentation = (() => {
    const FRAME_MS = 1000 / 30;
    const PREFILL_MS = 2 * FRAME_MS;
    const MAX_FRAME_AGE_MS = 4 * FRAME_MS;
    const MAX_QUEUE_FRAMES = 5;
    const DISPLAY_CLOCK_TOLERANCE_MS = 1;
    let active = null;

    function attach(video, attachOptions = {}) {
        if (!video?.parentElement) return;
        if (active?.video === video) {
            active.configure(attachOptions);
            active.sync();
            return;
        }
        if (typeof MediaStreamTrackProcessor !== 'function') return;
        detach();

        const canvas = document.createElement('canvas');
        canvas.className = 'webrtc-presentation';
        canvas.hidden = true;
        canvas.setAttribute('aria-hidden', 'true');
        video.after(canvas);

        const listeners = new AbortController();
        const options = { signal: listeners.signal };
        const queue = [];
        let context = null;
        let observedStream = null;
        let streamListeners = null;
        let input = null;
        let unsupportedTrack = null;
        let animation = null;
        let nextFrameAt = null;
        let lastTimestamp = null;
        let presentedFrames = 0;
        let width = 0;
        let height = 0;
        let forced = false;
        let unavailableNotified = false;
        let onUnavailable = typeof attachOptions.onCanvasUnavailable === 'function'
            ? attachOptions.onCanvasUnavailable : null;

        function notifyUnavailable(error) {
            if (!forced || unavailableNotified) return;
            unavailableNotified = true;
            try {
                if (onUnavailable) onUnavailable(error);
            } catch {
                // The caller's recovery UI is best-effort.
            }
        }

        function canRender() {
            const stream = video.srcObject;
            const track = stream?.getVideoTracks?.()[0];
            return !!(track && track.readyState !== 'ended' && track !== unsupportedTrack);
        }

        function clearQueue() {
            for (const sample of queue) sample.frame.close();
            queue.length = 0;
            nextFrameAt = null;
            lastTimestamp = null;
        }

        function stopInput() {
            const previous = input;
            input = null;
            if (previous) previous.reader.cancel().catch(() => {});
            if (animation !== null) cancelAnimationFrame(animation);
            animation = null;
            clearQueue();
            canvas.hidden = true;
        }

        function currentTrack() {
            const stream = video.srcObject;
            // With audio present, keep both tracks in native WebRTC playout.
            // The independent canvas queue would put video on a second clock.
            // Forced canvas mode has no native playout to stay in sync with,
            // so it renders the video track even while audio is silent.
            if (!forced && stream?.getAudioTracks?.().length) return null;
            return stream?.getVideoTracks?.()[0];
        }

        function schedule() {
            if (animation === null) animation = requestAnimationFrame(render);
        }

        function render(now) {
            animation = null;
            if (!input || document.hidden || (!forced && video.paused) ||
                currentTrack() !== input.track) {
                sync();
                return;
            }
            const displayTime = now + DISPLAY_CLOCK_TOLERANCE_MS;
            if (displayTime >= nextFrameAt) {
                // Preserve the 30 FPS clock after a busy compositor tick. Never
                // paint a burst to catch up, and discard stale queued frames.
                nextFrameAt += (Math.floor((displayTime - nextFrameAt) / FRAME_MS) + 1) * FRAME_MS;
                while (queue.length && now - queue[0].at > MAX_FRAME_AGE_MS) queue.shift().frame.close();
                const sample = queue.shift();
                if (sample) {
                    const { frame } = sample;
                    try {
                        if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
                            canvas.width = frame.displayWidth;
                            canvas.height = frame.displayHeight;
                        }
                        context.drawImage(frame, 0, 0, canvas.width, canvas.height);
                        presentedFrames++;
                        if (canvas.hidden) console.log('[RTC-Render] Software presentation active, target=30 FPS');
                        canvas.hidden = false;
                    } catch (error) {
                        unsupportedTrack = input.track;
                        stopInput();
                        console.warn('[RTC-Render] Canvas presentation failed, using native video:', error);
                        notifyUnavailable(error);
                    } finally {
                        frame.close();
                    }
                }
            }
            if (queue.length) schedule();
        }

        async function readFrames(source) {
            try {
                while (input === source) {
                    const result = await source.reader.read();
                    if (result.done) break;
                    const frame = result.value;
                    if (input !== source || document.hidden || (!forced && video.paused) ||
                        currentTrack() !== source.track) {
                        frame.close();
                        if (input === source) sync();
                        continue;
                    }
                    const now = performance.now();
                    if (frame.displayWidth !== width || frame.displayHeight !== height ||
                        (lastTimestamp !== null && frame.timestamp < lastTimestamp)) clearQueue();
                    width = frame.displayWidth;
                    height = frame.displayHeight;
                    lastTimestamp = frame.timestamp;
                    if (nextFrameAt === null || now - nextFrameAt > MAX_FRAME_AGE_MS) nextFrameAt = now + PREFILL_MS;
                    if (queue.length >= MAX_QUEUE_FRAMES) queue.shift().frame.close();
                    queue.push({ frame, at: now });
                    schedule();
                }
            } catch (error) {
                if (input === source) {
                    console.warn('[RTC-Render] Decoded-frame reader failed, using native video:', error);
                    notifyUnavailable(error);
                }
            } finally {
                if (input === source) {
                    unsupportedTrack = source.track;
                    stopInput();
                }
                source.reader.releaseLock();
            }
        }

        function sync() {
            const stream = video.srcObject;
            if (stream !== observedStream) {
                streamListeners?.abort();
                streamListeners = null;
                observedStream = stream;
                if (typeof stream?.addEventListener === 'function') {
                    streamListeners = new AbortController();
                    const streamOptions = { signal: streamListeners.signal };
                    stream.addEventListener('addtrack', sync, streamOptions);
                    stream.addEventListener('removetrack', sync, streamOptions);
                }
            }
            const track = currentTrack();
            const shouldRender = forced || !video.paused;
            if (track === input?.track && !document.hidden && shouldRender && track?.readyState !== 'ended') return;
            stopInput();
            if (!track || document.hidden || !shouldRender || track.readyState === 'ended' || track === unsupportedTrack) return;
            context ??= canvas.getContext('2d', { alpha: false });
            if (!context) return;
            try {
                const processor = new MediaStreamTrackProcessor({ track, maxBufferSize: MAX_QUEUE_FRAMES });
                input = { track, reader: processor.readable.getReader() };
                void readFrames(input);
            } catch (error) {
                unsupportedTrack = track;
                console.warn('[RTC-Render] Decoded-frame access unavailable, using native video:', error);
                notifyUnavailable(error);
            }
        }

        function configure(nextOptions = {}) {
            if (typeof nextOptions.onCanvasUnavailable === 'function') {
                onUnavailable = nextOptions.onCanvasUnavailable;
            }
        }

        function setForced(value) {
            const next = !!value;
            if (forced !== next) {
                forced = next;
                if (next) unavailableNotified = false;
            }
            sync();
            return forced && canRender();
        }

        function isForced() {
            return forced;
        }

        function destroy() {
            listeners.abort();
            streamListeners?.abort();
            stopInput();
            canvas.remove();
        }

        for (const event of ['loadedmetadata', 'playing', 'pause', 'emptied', 'ended', 'resize']) {
            video.addEventListener(event, sync, options);
        }
        document.addEventListener('visibilitychange', sync, options);
        active = {
            video, canvas, sync, configure, setForced, isForced, destroy,
            getPresentedFrames: () => presentedFrames,
        };
        sync();
    }

    function detach(video) {
        if (!active || (video && active.video !== video)) return;
        active.destroy();
        active = null;
    }

    function forceCanvas(video, attachOptions) {
        if (!active || (video && active.video !== video)) {
            if (video) attach(video, attachOptions);
        }
        if (!active || (video && active.video !== video)) return false;
        return active.setForced(true);
    }

    function releaseCanvas(video) {
        if (!active || (video && active.video !== video)) return false;
        return active.setForced(false);
    }

    function isCanvasForced(video) {
        if (!active || (video && active.video !== video)) return false;
        return active.isForced();
    }

    function fullscreen() {
        const canvas = active?.canvas;
        if (canvas && !canvas.hidden) return canvas.parentElement?.requestFullscreen?.();
    }

    function getPresentedFrames(video) {
        if (active && active.video === video && !active.canvas.hidden) return active.getPresentedFrames();
    }

    return {
        attach, detach, fullscreen, getPresentedFrames,
        forceCanvas, releaseCanvas, isCanvasForced,
    };
})();

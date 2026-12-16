window.HttpStreamPlayer = (() => {
    const scriptUrl = document.currentScript?.src;
    const libraryPromises = new Map();
    const BLOCKED_RETRY_DELAYS_MS = [300, 1000, 2500, 5000];
    let active = null;

    function loadLibrary(name, path) {
        if (window[name]) return Promise.resolve(window[name]);
        if (!libraryPromises.has(name)) {
            const pending = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = new URL(path, scriptUrl).href;
                script.onload = () => window[name] ? resolve(window[name]) : reject(new Error(`${name} unavailable`));
                script.onerror = () => {
                    script.remove();
                    reject(new Error(`Could not load ${name}`));
                };
                document.head.appendChild(script);
            }).catch(error => {
                libraryPromises.delete(name);
                throw error;
            });
            libraryPromises.set(name, pending);
        }
        return libraryPromises.get(name);
    }

    function destroy() {
        const session = active;
        active = null;
        if (!session) return;
        session.events.abort();
        try {
            session.player?.destroy();
            if (session.nativeVideo) {
                session.nativeVideo.pause();
                session.nativeVideo.removeAttribute('src');
                session.nativeVideo.load();
            }
        } catch (error) {
            console.warn('[HTTP playback] Player cleanup failed:', error);
        }
    }

    async function play(video, { protocol = 'http-flv', url, audioOnly, onPlaying, onPause, onLag, onBlocked, onError, onStats }) {
        destroy();
        const session = { events: new AbortController(), player: null };
        active = session;
        const isCurrent = () => active === session;
        const isHls = protocol === 'hls';
        let started = false;
        let waitingSince = null;
        let blocked = false;
        let blockedRetryTimer = null;
        let blockedRetryAttempt = 0;
        const options = { signal: session.events.signal };
        let mediaInfo = isHls ? {} : null;
        const publishStats = () => {
            if (!isCurrent()) return;
            const info = mediaInfo || {};
            const width = video.videoWidth || info.width;
            const height = video.videoHeight || info.height;
            const frames = video.getVideoPlaybackQuality?.();
            const metadata = info.metadata;
            onStats?.({
                started, bufferingSince: waitingSince,
                video: audioOnly ? { status: isHls ? 'video hidden' : 'audio-only stream' } : info.hasVideo === false ? { status: 'No video track' } : {
                    codec: info.videoCodec,
                    resolution: width && height ? `${width}x${height}` : null,
                    sourceFps: info.fps,
                    declaredBitrate: metadata?.videodatarate > 0 ? `${metadata.videodatarate} kbps` : null,
                    totalFrames: frames?.totalVideoFrames,
                    droppedFrames: frames?.droppedVideoFrames,
                },
                audio: info.hasAudio === false ? { status: 'No audio track' } : !info.audioCodec ? null : {
                    codec: info.audioCodec,
                    sampleRate: info.audioSampleRate ? `${info.audioSampleRate} Hz` : null,
                    channels: info.audioChannelCount,
                    declaredBitrate: metadata?.audiodatarate > 0 ? `${metadata.audiodatarate} kbps` : null,
                },
            });
        };
        video.addEventListener('loadedmetadata', publishStats, options);
        video.addEventListener('resize', publishStats, options);
        let lastTimeUpdate = -Infinity;
        video.addEventListener('timeupdate', () => {
            const now = performance.now();
            if (now - lastTimeUpdate < 1000) return;
            lastTimeUpdate = now;
            publishStats();
        }, options);
        video.addEventListener('waiting', () => {
            if (started && !video.paused && !document.hidden) waitingSince ??= performance.now();
        }, options);
        video.addEventListener('playing', () => {
            clearBlockedRecovery();
            const stalledAt = waitingSince;
            waitingSince = null;
            if (stalledAt !== null) onLag?.(Math.floor(performance.now() - stalledAt), stalledAt);
            const first = !started;
            started = true;
            publishStats();
            onPlaying(first);
        }, options);
        const stopPlayback = () => {
            waitingSince = null;
            onPause?.();
        };
        video.addEventListener('pause', stopPlayback, options);
        video.addEventListener('ended', stopPlayback, options);
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                waitingSince = null;
                publishStats();
            }
        }, options);
        const fail = message => {
            if (isCurrent()) onError(message);
        };
        const clearBlockedRecovery = () => {
            blocked = false;
            blockedRetryAttempt = 0;
            if (blockedRetryTimer !== null) {
                clearTimeout(blockedRetryTimer);
                blockedRetryTimer = null;
            }
        };
        const scheduleBlockedRecovery = () => {
            if (!isCurrent() || !blocked || !video.paused || blockedRetryTimer !== null) return;
            const delay = BLOCKED_RETRY_DELAYS_MS[blockedRetryAttempt++];
            if (delay === undefined) return;
            blockedRetryTimer = setTimeout(() => {
                blockedRetryTimer = null;
                if (!isCurrent() || !blocked || !video.paused) return;
                resume(true);
            }, delay);
        };
        const retryBlockedOnGesture = () => {
            if (!isCurrent() || !blocked || !video.paused) return;
            if (blockedRetryTimer !== null) {
                clearTimeout(blockedRetryTimer);
                blockedRetryTimer = null;
            }
            blockedRetryAttempt = 0;
            resume(true);
        };
        const resume = (silent = false) => {
            if (!isCurrent()) return;
            return video.play().catch(error => {
                if (!isCurrent() || error.name === 'AbortError') return;
                if (error.name === 'NotAllowedError') {
                    if (!blocked) {
                        blocked = true;
                        blockedRetryAttempt = 0;
                        ['touchend', 'click', 'keydown'].forEach(name => {
                            document.addEventListener(name, retryBlockedOnGesture, { capture: true, signal: session.events.signal });
                        });
                        document.addEventListener('visibilitychange', () => {
                            if (!document.hidden) retryBlockedOnGesture();
                        }, options);
                    }
                    scheduleBlockedRecovery();
                    if (!silent) onBlocked?.(() => resume(true));
                } else fail(error.message);
            });
        };
        if (isHls) {
            const canPlayNative = Boolean(video.canPlayType('application/vnd.apple.mpegurl'));
            const preferLibrary = !canPlayNative || (globalThis.navigator?.vendor !== 'Apple Computer, Inc.' &&
                (window.MediaSource || window.ManagedMediaSource));
            const Hls = preferLibrary ? await loadLibrary('Hls', '../hls/hls-1.7.5.min.js').catch(error => {
                if (!canPlayNative) throw error;
                return null;
            }) : null;
            if (!isCurrent()) return;
            if (!Hls?.isSupported()) {
                if (!canPlayNative) throw new Error('This browser does not support HLS playback');
                session.nativeVideo = video;
                video.addEventListener('error', () => fail(`Native HLS error (${video.error?.code || 'unknown'})`), options);
                video.src = url;
                await resume();
                return;
            }
            const player = new Hls();
            session.player = player;
            player.on(Hls.Events.ERROR, (_event, data) => {
                if (data.fatal) fail(`${data.type}: ${data.details}`);
            });
            const bufferCodecs = {};
            const updateLevel = () => {
                const level = player.levels[player.currentLevel];
                const audioTrack = player.audioTracks[player.audioTrack];
                mediaInfo = { width: level?.width, height: level?.height,
                    fps: level?.attrs?.['FRAME-RATE'], videoCodec: level?.videoCodec || bufferCodecs.video,
                    audioCodec: audioTrack?.audioCodec || level?.audioCodec || bufferCodecs.audio };
                publishStats();
            };
            player.on(Hls.Events.BUFFER_CODECS, (_event, tracks) => {
                if (tracks.video?.codec) bufferCodecs.video = tracks.video.codec;
                if (tracks.audio?.codec) bufferCodecs.audio = tracks.audio.codec;
                updateLevel();
            });
            player.on(Hls.Events.LEVEL_SWITCHED, updateLevel);
            player.on(Hls.Events.AUDIO_TRACK_SWITCHED, updateLevel);
            player.on(Hls.Events.FRAG_CHANGED, updateLevel);
            player.attachMedia(video);
            player.loadSource(url);
        } else {
            const mpegts = await loadLibrary('mpegts', '../mpegts/mpegts-1.8.2.js');
            if (!isCurrent()) return;
            if (!mpegts.getFeatureList().mseLivePlayback) throw new Error('This browser does not support HTTP-FLV live playback');
            const player = mpegts.createPlayer({
                type: 'flv', isLive: true, url, ...(audioOnly ? { hasVideo: false } : {}),
            });
            session.player = player;
            player.on(mpegts.Events.MEDIA_INFO, info => {
                mediaInfo = info;
                publishStats();
            });
            player.on(mpegts.Events.STATISTICS_INFO, publishStats);
            player.on(mpegts.Events.ERROR, (type, detail) => fail(`${type}: ${detail}`));
            player.attachMediaElement(video);
            player.load();
        }
        await resume();
    }

    return { play, destroy };
})();

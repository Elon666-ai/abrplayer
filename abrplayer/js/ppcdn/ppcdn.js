/**
 * ppcdn.js
 * Thin wrapper around the bundled pplayer SDK (js/ppcdn/pplayer-sdk.js). The
 * SDK is a complete edge-node WHEP player that owns its own <video>, an
 * overlaid statistics panel and the quality dropdown, and reports pull stats
 * to ppcenter. We mount it into the dedicated #ppcdn-player container and
 * delegate every control to it (play / exit / switch_quality / mute / snapshot
 * / record / fullscreen / show_statistics).
 *
 * This is a classic script so it can share globals with abrplayer.js/
 * utils.js/main.js; it loads the ES-module SDK lazily via dynamic import().
 */
window.PpcdnPlayer = (function () {
    'use strict';

    const scriptBase = (function () {
        try {
            return new URL('./', document.currentScript.src).href;
        } catch (e) {
            return '/js/ppcdn/';
        }
    })();

    const state = {
        ready: false,
        PPPlayer: null,
        player: null,
        active: false,
        // Page-level mute preference (URL ?muted=, setmuted command, cookie).
        // The SDK mounts its own <video> and its `muted` attribute is only
        // defaultMuted, so the real element property has to be re-applied
        // after every mount/play instead of being inherited from the page.
        muted: null,
        volume: 1
    };
    let creatingPromise = null;
    let playbackGeneration = 0;
    let statSessionSource = null;

    function applyMutePreference(player) {
        if (!player || typeof state.muted !== 'boolean') return;
        try {
            if (state.muted) player.mute();
            else player.unmute();
        } catch (e) {}
    }

    function applyVolumePreference() {
        const video = document.querySelector('#ppcdn-player .pplayer-sdk-root video');
        if (video) video.volume = state.volume;
    }

    async function ensureModule() {
        if (state.ready) return;
        // The SDK's abr-engine.mjs judges the link from WebRTC receive stats
        // (RTT, loss, decoded FPS, availableIncomingBitrate) - it no longer
        // downloads a probe asset, so the old __pplayerBwProbeUrls hook is gone.
        // Layer decisions stay entirely inside the SDK.
        const mod = await import(scriptBase + 'pplayer-sdk.js?v=1.0.82');
        state.PPPlayer = (mod && (mod.default || mod.PPPlayer)) || window.PPPlayer;
        state.ready = true;
    }

    async function ensurePlayer() {
        if (state.player) return state.player;
        if (!creatingPromise) {
            creatingPromise = (async function () {
                await ensureModule();
                state.player = await state.PPPlayer.create({
                    container: '#ppcdn-player',
                    controls: false,
                    // Fill the fixed-aspect container (see applyCanvasLayout) and
                    // don't fall back to the SDK's own 16:9 aspect.
                    height: '100%',
                    onPlaySessionStart: function (whepUrl, loadTime, quality) {
                        if (!whepUrl) return;
                        statSessionSource = whepUrl;
                        ApiPostStartPlay(whepUrl, true, 'ok', loadTime, -1, supportsHEVC(), quality);
                    },
                    onPlaySessionEnd: function (playDuration) {
                        const source = statSessionSource;
                        statSessionSource = null;
                        if (source) ApiPostEndPlay(source, playDuration);
                    },
                    onPlaybackLag: function (whepUrl, lagDuration) {
                        if (state.active && whepUrl) ApiPostPlayLag(whepUrl, lagDuration);
                    },
                    // The SDK owns its own #quality-select and switches layers
                    // internally. Hand the track update to the page so the
                    // frozen cover from a quality switch can be revealed.
                    onTracksInfo: function (tracks, activeId) {
                        // A layer switch can remount/replace the SDK's <video>;
                        // keep it on the page's mute preference.
                        applyMutePreference(state.player);
                        applyVolumePreference();
                        if (typeof window.onPpcdnTracksInfo === 'function') {
                            try { window.onPpcdnTracksInfo(tracks, activeId); } catch (e) {}
                        }
                    }
                });
                applyVolumePreference();
                return state.player;
            })();
        }
        return creatingPromise;
    }

    // Mirrors the Tencent canvas: fwh = 1280x720, fwv = 720x1280. The container
    // (#ppcdn-player) is sized by these CSS vars, and the SDK root fills it.
    function applyCanvasLayout(streamName) {
        const container = document.getElementById('ppcdn-player');
        if (!container) return;
        let profile = null;
        if (typeof getCanvasProfile === 'function') {
            profile = getCanvasProfile(streamName);
        }
        const aspectW = (profile && (profile.aspectW || profile.width)) || 720;
        const aspectH = (profile && (profile.aspectH || profile.height)) || 1280;
        const maxWidth = (profile && profile.maxWidth) || '720px';
        container.style.setProperty('--video-aspect-w', aspectW);
        container.style.setProperty('--video-aspect-h', aspectH);
        container.style.setProperty('--video-max-width', maxWidth);
    }

    let configCache = null;
    async function resolveConfig() {
        if (configCache) return configCache;
        try {
            const response = await fetch('/api/play/ppcdn-config', {
                method: 'GET',
                headers: { 'Content-Type': 'application/json' },
                cache: 'no-store'
            });
            if (!response.ok) return null;
            const result = await response.json();
            const data = result && result.code === 0 ? result.data : null;
            if (!data || !data.appId || !data.ppcenter) return null;
            configCache = { appId: data.appId, ppcenter: data.ppcenter };
            return configCache;
        } catch (e) {
            return null;
        }
    }

    const HTTP_STREAM_CODEC = 'h264';

    async function requestHttpStreamBase(streamName) {
        const config = await resolveConfig();
        if (!config) throw new Error('PPCDN appId/ppcenter config is missing');

        const codec = HTTP_STREAM_CODEC;
        const linkUrl = new URL('/v1/play/link', config.ppcenter);
        const linkBody = { appId: config.appId, streamName };
        const headers = { 'Content-Type': 'application/json' };
        const requestLink = body => fetch(linkUrl, { method: 'POST', headers, body: JSON.stringify(body) });
        let response = await requestLink({ ...linkBody, decision: { codec, preferP2P: false } });
        let link = await response.json().catch(() => null);
        if (response.status === 503 && link?.code === 'no_edge_available') {
            response = await requestLink(linkBody);
            link = await response.json().catch(() => null);
        }
        if (!response.ok) throw new Error(`PPCDN play link failed (HTTP ${response.status})`);

        let decision = link?.decision;
        if (!decision) {
            if (!link?.txTime || !link?.txSecret) throw new Error('PPCDN play link did not include a viewer token');
            const clientId = globalThis.crypto?.randomUUID?.() || `abrplayer-${Date.now()}-${Math.random().toString(36).slice(2)}`;
            response = await fetch(new URL('/v1/play/requests', config.ppcenter), {
                method: 'POST',
                headers: { ...headers, Authorization: `Bearer ${config.appId}:${link.txTime}:${link.txSecret}` },
                body: JSON.stringify({ streamName, clientId, codec, capabilities: ['whep'] })
            });
            if (!response.ok) throw new Error(`PPCDN play decision failed (HTTP ${response.status})`);
            decision = await response.json();
        }

        if (!decision?.edgeStreamUrl) throw new Error('PPCDN play decision did not include an edge stream URL');
        const url = new URL(decision.edgeStreamUrl);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
            !url.searchParams.get('txTime') || !url.searchParams.get('txSecret')) {
            throw new Error('PPCDN play decision did not include a signed HTTP edge stream URL');
        }
        return url.href;
    }

    const pendingHttpStreamBases = new Map();
    async function resolveHttpStreamUrl(streamName, protocol) {
        if (!pendingHttpStreamBases.has(streamName)) {
            const request = requestHttpStreamBase(streamName).finally(() => pendingHttpStreamBases.delete(streamName));
            pendingHttpStreamBases.set(streamName, request);
        }
        const url = new URL(await pendingHttpStreamBases.get(streamName));
        const extension = protocol === 'hls' ? 'm3u8' : 'flv';
        url.pathname = `${url.pathname.replace(/\/+$/, '')}/${HTTP_STREAM_CODEC}.${extension}`;
        return url.href;
    }

    function setVisible(visible) {
        const ppcdnEl = document.getElementById('ppcdn-player');
        const txEl = document.getElementById('local-video');
        if (ppcdnEl) ppcdnEl.hidden = !visible;
        if (txEl) txEl.style.display = visible ? 'none' : '';
    }

    async function play(options) {
        const generation = ++playbackGeneration;
        const player = await ensurePlayer();
        if (generation !== playbackGeneration) return;
        applyCanvasLayout(options && options.streamName);
        setVisible(true);
        // Move a pinned last-frame cover onto the ppcdn container (or keep it
        // there) so the switch does not flash a blank player.
        if (typeof reattachFrozenFrame === 'function') reattachFrozenFrame();
        // The SDK's <video> is mounted with a `muted` content attribute, which
        // only sets defaultMuted - the element itself still starts unmuted.
        // Record the page preference and apply it before and after play() so a
        // muted page (or a ?muted=1 embed) never starts blasting audio on this
        // line, no matter when the SDK mounts its element.
        if (options && typeof options.muted === 'boolean') {
            state.muted = !!options.muted;
        }
        applyMutePreference(player);
        applyVolumePreference();
        state.active = true;
        const result = await player.play(options);
        if (generation !== playbackGeneration) return;
        applyMutePreference(player);
        applyVolumePreference();
        return result;
    }

    function destroy() {
        playbackGeneration++;
        const wasActive = state.active;
        state.active = false;
        if (wasActive) window.WebRtcPresentation?.detach();
        setVisible(false);
        // Only tear the SDK down when the ppcdn player was actually running.
        // Its synchronous stopStream() unconditionally resets #quality-select
        // to "Auto" + disabled, so calling it on every destroyPlayer() (e.g.
        // attachPlayer() on the tencent line) would wipe the tencent ladder
        // after it was rebuilt.
        //
        // exit() without `force` only *parks* the session for 30s (it keeps
        // the WHEP peer connection, the control WebSocket and the edge pull
        // alive so a same-stream play can reattach without renegotiating).
        // We always want a real teardown here - the CDN line is being
        // destroyed/switched - so pass force:true, which also runs the
        // synchronous stopStream() that resets #quality-select.
        if (wasActive && typeof window !== 'undefined' && window.pplayer && typeof window.pplayer.exit === 'function') {
            try { window.pplayer.exit({ force: true }); } catch (e) {}
        }
    }

    async function switchQuality(value) {
        if (!state.player) return false;
        return state.player.switch_quality(value);
    }

    async function setMuted(muted) {
        state.muted = !!muted;
        if (!state.player) return;
        return muted ? state.player.mute() : state.player.unmute();
    }

    function setVolume(volume) {
        const next = Number(volume);
        if (!Number.isFinite(next)) return;
        state.volume = Math.min(1, Math.max(0, next));
        applyVolumePreference();
    }

    async function fullscreen() {
        if (!state.player) return;
        return window.WebRtcPresentation?.fullscreen() || state.player.fullscreen();
    }

    async function snapshot() {
        if (!state.player) return null;
        return state.player.snapshot();
    }

    async function record() {
        if (!state.player) return false;
        return state.player.record();
    }

    async function toggleStats(show) {
        if (!state.player) return;
        return show ? state.player.show_statistics() : state.player.hide_statistics();
    }

    async function getState() {
        if (!state.player) return null;
        return state.player.get_state();
    }

    return {
        ensureModule: ensureModule,
        ensurePlayer: ensurePlayer,
        resolveConfig: resolveConfig,
        resolveHttpStreamUrl: resolveHttpStreamUrl,
        play: play,
        destroy: destroy,
        switchQuality: switchQuality,
        setMuted: setMuted,
        setVolume: setVolume,
        fullscreen: fullscreen,
        snapshot: snapshot,
        record: record,
        toggleStats: toggleStats,
        getState: getState,
        setVisible: setVisible,
        applyCanvasLayout: applyCanvasLayout,
        isActive: function () { return state.active; }
    };
})();

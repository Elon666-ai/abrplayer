/**
 * utils-v1.0.3.js
 * 通用工具函数、网络助手、DOM 操作、能力检测
 */

/* ------------------------
   CONFIG / 全局参数
   ------------------------ */
const CONFIG_API = {
  API_GET_WEBRTC_URL: '/api/play/txUrl',
  API_GET_WEBRTC_URLS: '/api/play/webrtc-urls',
  API_START_PLAY_URL: '/api/stat/play/start',
  API_STOP_PLAY_URL: '/api/stat/play/end',
  API_PLAY_LAG_URL: '/api/stat/lag'
};

const SNAPSHOT_STORE_INTERVAL_MS = 120000;
const FALLBACK_SNAPSHOT_STORAGE_KEY = 'abrplayer:fallbackSnapshot';
const FALLBACK_SNAPSHOT_MAX_SIDE = 960;

const STATAPI_CONFIG_URL = '/api/settings/app-env';
const STATAPI_CONFIG = {
    env: 'test',
    baseUrl: '',
    ready: false
};
let statapiConfigPromise = null;
let snapshotStoreTimer = null;
let snapshotRetryTimer = null;
let snapshotStoreGen = 0;
let lastSnapshotStoreAt = 0;
let statapiDisabledLogged = false;

const RECORD_DURATION_CONFIG_URL = '/api/settings/record-duration';
let recordDurationConfigPromise = null;

async function initRecordDurationConfig(force) {
    if (recordDurationConfigPromise && !force) return recordDurationConfigPromise;

    recordDurationConfigPromise = (async function() {
        try {
            const response = await fetch(RECORD_DURATION_CONFIG_URL, { method: 'GET', cache: 'no-store' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const result = await response.json();
            const seconds = result && result.data ? Number(result.data.seconds) : NaN;
            if (Number.isFinite(seconds) && seconds > 0) {
                RECORD_MAX_DURATION_MS = seconds * 1000;
                console.log(`[Record] max duration configured: ${seconds}s`);
                const button = document.getElementById('recordPlay');
                if (button) button.setAttribute('data-tooltip', `Record video (max ${seconds}s)`);
            }
        } catch (err) {
            console.warn(`[Record] using default max duration (${RECORD_MAX_DURATION_MS / 1000}s): ${err && err.message ? err.message : err}`);
        }
        return RECORD_MAX_DURATION_MS;
    })();

    return recordDurationConfigPromise;
}

function joinBaseURL(baseUrl, path) {
    const base = String(baseUrl || '').replace(/\/+$/, '');
    const suffix = String(path || '').startsWith('/') ? String(path || '') : `/${path || ''}`;
    return base ? `${base}${suffix}` : suffix;
}

function statApiURL(path) {
    return STATAPI_CONFIG.baseUrl ? joinBaseURL(STATAPI_CONFIG.baseUrl, path) : '';
}

function shouldSkipStatApiPost(action) {
    if (STATAPI_CONFIG.baseUrl) return false;
    if (!statapiDisabledLogged) {
        console.warn(`[StatAPI] disabled: missing baseUrl, skip ${action}.`);
        statapiDisabledLogged = true;
    }
    return true;
}

async function initStatApiConfig(force) {
    if (STATAPI_CONFIG.ready && !force) return STATAPI_CONFIG;
    if (statapiConfigPromise && !force) return statapiConfigPromise;

    statapiConfigPromise = (async function() {
        try {
            const response = await fetch(STATAPI_CONFIG_URL, { method: 'GET', cache: 'no-store' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const result = await response.json();
            const data = result && result.data ? result.data : {};
            const domain = String(data.baseUrl || data.domain || '').trim().replace(/\/+$/, '');
            if (!domain) throw new Error('empty statapi domain');
            STATAPI_CONFIG.env = String(data.env || STATAPI_CONFIG.env || 'test').toLowerCase();
            STATAPI_CONFIG.baseUrl = domain;
            STATAPI_CONFIG.ready = true;
            console.log(`[StatAPI] env=${STATAPI_CONFIG.env}, baseUrl=${STATAPI_CONFIG.baseUrl}`);
        } catch (err) {
            STATAPI_CONFIG.ready = true;
            console.warn(`[StatAPI] using same-origin API fallback: ${err && err.message ? err.message : err}`);
        } finally {
            statapiConfigPromise = null;
        }
        return STATAPI_CONFIG;
    })();

    return statapiConfigPromise;
}

/* ------------------------
   基础工具
   ------------------------ */
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function debounce(fn, wait) {
    let t;
    return function (...args) {
        clearTimeout(t);
        t = setTimeout(() => fn.apply(this, args), wait);
    }
}

/* ------------------------
   Cookie / URL Helpers
   ------------------------ */
function getCookie(name) {
    var m = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return m ? decodeURIComponent(m.pop()) : null;
}

function setCookie(name, value, days) {
    var expires = '';
    if (days) {
        var d = new Date(); d.setTime(d.getTime() + (days * 24 * 60 * 60 * 1000));
        expires = '; expires=' + d.toUTCString();
    }
    document.cookie = name + '=' + encodeURIComponent(value) + expires + '; path=/';
}

function getStreamNameFromUrl(url) {
    if (!url) return null;
    const match = url.match(/\/(live\/[^?]+)/);
    if (match) return match[1];
    // ppcdn WHEP URL: /{appId}/{streamName}/{codec}/whep/{session}
    const whep = url.match(/\/([^/?#]+)\/([^/?#]+)\/(?:h264|hevc)\/whep(?:\/|$)/);
    if (whep) return 'live/' + whep[2];
    return null;
}

function getBareStreamNameFromUrl(url) {
    const streamName = getStreamNameFromUrl(url);
    return streamName ? streamName.replace(/^live\//, '') : null;
}

// Mask the signature but keep host/path/txTime, so a manual pick and an ABR
// switch can be compared from the console: they must resolve the same URL.
function describePlaybackUrlForLog(url) {
    if (!url) return '(none)';
    try {
        const u = new URL(url);
        const parts = [];
        u.searchParams.forEach((value, key) => {
            parts.push(/secret|token|sign|key/i.test(key) ? `${key}=***` : `${key}=${value}`);
        });
        return `${u.protocol}//${u.host}${u.pathname}${parts.length ? '?' + parts.join('&') : ''}`;
    } catch (e) {
        return String(url).replace(/(txSecret|secret|token)=[^&]+/gi, '$1=***');
    }
}

function cacheWebrtcUrlForStream(stream, url) {
    if (!stream || !url) return;
    try {
        sessionStorage.setItem(`abrplayer:webrtc:${stream}`, url);
    } catch (e) {}
}

function getCachedWebrtcUrlForStream(stream) {
    if (!stream) return null;
    try {
        const cached = sessionStorage.getItem(`abrplayer:webrtc:${stream}`);
        if (cached && getBareStreamNameFromUrl(cached) === stream) return cached;
    } catch (e) {}

    const cookieUrl = getCookie('phil_stream_url');
    if (cookieUrl && getBareStreamNameFromUrl(cookieUrl) === stream) return cookieUrl;
    return null;
}

function normalizeSnapshotStreamName(streamName) {
    const value = String(streamName || '').trim();
    if (!value) return '';
    return value
        .replace(/_standard_hevc$/i, '')
        .replace(/_standard$/i, '')
        .replace(/_economic$/i, '')
        .replace(/_audio$/i, '');
}

function buildCanvasProfile(width, height) {
    width = Number(width) || 720;
    height = Number(height) || 1280;
    return {
        width: width,
        height: height,
        aspectRatio: `${width} / ${height}`,
        aspectW: width,
        aspectH: height,
        maxWidth: `${width}px`,
        quality: `${width}x${height}`
    };
}

let currentCanvasProfile = buildCanvasProfile(720, 1280);

function getCanvasProfile(streamOrUrl) {
    const streamName = streamOrUrl && streamOrUrl.includes('://')
        ? getStreamNameFromUrl(streamOrUrl)
        : streamOrUrl;

    if (streamName && (streamName.includes('-fwh') || streamName.includes('_fwh'))) {
        return buildCanvasProfile(1280, 720);
    }

    return buildCanvasProfile(720, 1280);
}

function resolveCanvasProfile(arg1, arg2) {
    if (typeof arg1 === 'number' && typeof arg2 === 'number' && arg1 > 0 && arg2 > 0) {
        return buildCanvasProfile(arg1, arg2);
    }

    if (arg1 && typeof arg1 === 'object') {
        const width = arg1.videoWidth || arg1.width || 0;
        const height = arg1.videoHeight || arg1.height || 0;
        if (width > 0 && height > 0) {
            return buildCanvasProfile(width, height);
        }
    }

    return getCanvasProfile(arg1);
}

function updateCanvasProfile(arg1, arg2) {
    currentCanvasProfile = resolveCanvasProfile(arg1, arg2);
    applyCanvasLayout(currentCanvasProfile);
    return currentCanvasProfile;
}

function getDomainFromUrlRegex(urlStr) {
    if (!urlStr) return null;
    // 匹配 :// 之后，直到遇到下一个 / 或者字符串结束
    const match = urlStr.match(/:\/\/(.[^/]+)/);
    if (match && match[1]) {
        // 移除可能存在的端口号 (例如 domain.com:8080 -> domain.com)
        return match[1].split(':')[0];
    }
    return null;
}

/* ------------------------
   Capability Detection (HEVC)
   ------------------------ */
let _hevcSupportCached = null;

async function detectHevcCapability() {
    if (_hevcSupportCached !== null) return _hevcSupportCached;
    let supported = false;
    if (navigator.mediaCapabilities && navigator.mediaCapabilities.decodingInfo) {
        try {
            const info = await navigator.mediaCapabilities.decodingInfo({
                type: "file",
                video: {
                    contentType: 'video/mp4; codecs="hvc1.1.6.L93.B0"',
                    width: 1280, height: 720, bitrate: 2000000, framerate: 30,
                },
            });
            supported = info.supported;
            console.log(`[Capability] MediaCapabilities check: ${supported}`);
        } catch (e) {
            supported = internalCanPlayHevc();
        }
    } else {
        supported = internalCanPlayHevc();
    }
    _hevcSupportCached = supported;
    console.log(`[Capability] HEVC Support: ${_hevcSupportCached}`);
    return _hevcSupportCached;
}

function internalCanPlayHevc() {
    const v = document.createElement("video");
    return v.canPlayType('video/mp4; codecs="hvc1"').replace(/^no$/, '') !== '';
}

function supportsHEVC() {
    if (_hevcSupportCached === null) return false;
    return _hevcSupportCached;
}

/* ------------------------
   Network Helpers
   ------------------------ */
async function getWebrtcUrl(stream) {
    let webrtcUrl = getCachedWebrtcUrlForStream(stream);
    if (!stream) return webrtcUrl;
    const url = `${CONFIG_API.API_GET_WEBRTC_URL}?stream=${encodeURIComponent(stream)}`;
    try {
        const response = await fetch(url, {
            method: 'GET',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer 123@VideoStat' },
            cache: 'no-store'
        });
        if (!response.ok) return webrtcUrl;
        const result = await response.json();
        if (result && result.code === 0 && result.data && result.data.webrtc) {
            cacheWebrtcUrlForStream(stream, result.data.webrtc);
            return result.data.webrtc;
        } else {
            return webrtcUrl;
        }
    } catch (error) {
        return webrtcUrl;
    }
}

/**
 * 手动播放模式：按 app/streamName 路径请求 WebRTC 播放地址（不走 site/view/quality 解析）。
 * @param {string} path - 形如 "live/table-view"
 * @returns {string|null} webrtc 地址，失败返回 null
 */
async function getWebrtcUrlForPath(path) {
    const value = String(path || '').trim().replace(/^\/+|\/+$/g, '');
    if (!value) return null;
    const url = `${CONFIG_API.API_GET_WEBRTC_URL}?path=${encodeURIComponent(value)}`;
    try {
        const response = await fetch(url, {
            method: 'GET',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer 123@VideoStat' },
            cache: 'no-store'
        });
        if (!response.ok) return null;
        const result = await response.json();
        if (result && result.code === 0 && result.data && result.data.webrtc) {
            return result.data.webrtc;
        }
        return null;
    } catch (error) {
        return null;
    }
}

// Same-origin player API: returns every configured quality level's WebRTC URL
// in one call. Does not require an external API key.
async function getPlayWebrtcUrls(site, view) {
    const params = new URLSearchParams({ site: site || '', view: view || '' });
    try {
        const response = await fetch(`${CONFIG_API.API_GET_WEBRTC_URLS}?${params}`, {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' },
            cache: 'no-store'
        });
        if (!response.ok) return null;
        const result = await response.json();
        const map = result && result.code === 0 && result.data && result.data['quality-levels'];
        return map && typeof map === 'object' ? map : null;
    } catch (error) {
        return null;
    }
}

// Resolve a level's WebRTC URL from the cached map fetched for the current
// site/view, so per-level address overrides are honored.
async function getWebrtcUrlForLevel(level) {
    const ctx = window.__abrPlayContext || {};
    let map = window.__abrLevelUrls;
    if (!map && ctx.site && ctx.view) {
        map = await getPlayWebrtcUrls(ctx.site, ctx.view);
        if (map) window.__abrLevelUrls = map;
    }
    if (!map || !level) return null;
    if (level === 'bottom') level = 'standard';
    return map[level] || null;
}

/**
 * 通用测速请求执行器
 * @param {string} url - 测速地址
 * @returns {number} kbps (失败返回 0)
 */
async function probeBandwidth(url) {
    // Measure the second half of the download, not the whole request: the
    // total includes DNS/TCP/TLS/TTFB (RTT) and TCP slow start, which used to
    // make a ~6 Mbps link read like 3 Mbps and a ~1.2 Mbps link read like
    // 0.78 Mbps. The ABR thresholds compare against this number, so the bias
    // both blocked upgrades and triggered needless downgrades.
    const TARGET_BYTES = 122880; // 120KB
    const MID_BYTES = TARGET_BYTES / 2;
    let received = 0;
    let firstByteAt = 0;
    let midAt = 0;
    let midBytes = 0;
    let endAt = 0;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const startedAt = performance.now();
    try {
        const response = await fetch(url, {
            method: 'GET',
            signal: controller.signal,
            cache: 'no-store'
        });

        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (!response.body) throw new Error('No body');

        const reader = response.body.getReader();
        while(true) {
            const {done, value} = await reader.read();
            const now = performance.now();
            if (done) {
                endAt = now;
                break;
            }
            if (!firstByteAt) firstByteAt = now;
            received += value.length;
            if (!midAt && received >= MID_BYTES) {
                midAt = now;
                midBytes = received;
            }
            if (received >= TARGET_BYTES) {
                endAt = now;
                controller.abort();
                break;
            }
        }
    } catch(e) {
        if (received < 1024) {
            if (e.name !== 'AbortError') {
                console.warn(`[BW] probe failed: ${e.message}.`);
            }
            clearTimeout(timeoutId);
            return null;
        }
        endAt = performance.now();
    }

    clearTimeout(timeoutId);
    if (!endAt) endAt = performance.now();
    const fromTime = midAt || firstByteAt || startedAt;
    const fromBytes = midAt ? midBytes : 0;
    const span = endAt - fromTime;
    const bytes = received - fromBytes;
    if (span > 0 && bytes > 0) return (bytes*8/span).toFixed(1);

    // Body smaller than the midpoint, or everything arrived in one chunk.
    let fallbackFrom = firstByteAt || startedAt;
    if (endAt - fallbackFrom <= 0) fallbackFrom = startedAt;
    const fallbackSpan = endAt - fallbackFrom;
    if (fallbackSpan <= 0 || received <= 0) return null;
    return (received*8/fallbackSpan).toFixed(1);
}

/* ------------------------
   Visual / DOM Helpers
   ------------------------ */
function createVideoElementIfMissing() {
    const parentNode = document.getElementById('local-video');
    let videoElement = document.getElementById('tx-player');
    if (videoElement) return videoElement;
    
    // 清理旧的
    if (parentNode) {
        const existing = parentNode.querySelectorAll('video');
        existing.forEach(v => v.remove());
        
        videoElement = document.createElement('video');
        videoElement.setAttribute('id', 'tx-player');
        videoElement.setAttribute('playsinline', '');
        videoElement.setAttribute('webkit-playsinline', '');
        parentNode.appendChild(videoElement);
    }
    return videoElement;
}

function applyCanvasLayout(streamOrUrl) {
    const container = document.getElementById('local-video');
    const profile = resolveCanvasProfile(streamOrUrl);

    document.documentElement.style.maxWidth = '100%';
    document.body.style.maxWidth = '100%';

    if (!container) return;

    container.style.setProperty('--video-aspect-w', profile.aspectW || profile.width);
    container.style.setProperty('--video-aspect-h', profile.aspectH || profile.height);
    container.style.setProperty('--video-max-width', profile.maxWidth);
    container.style.aspectRatio = '';
    container.style.maxWidth = '';
}

// A frozen frame can be pinned across a quality switch: the cover has to
// outlive destroyPlayer() (which rebuilds the video element) and only be
// removed once the new stream actually paints. See freezeLastFrame().
let frozenFramePinned = false;
let frozenFrameGuardTimer = null;
let frozenFrameAutoRevealTimer = null;
// Safety net only: a switch that never reports a new frame must not leave the
// old frame up forever. Audio-only covers are pinned permanently instead.
const FROZEN_FRAME_GUARD_MS = 10000;

function isFrameFrozen() {
    return frozenFramePinned;
}

// Places the cover over whichever player is on screen. ppcdn draws into its
// own container (#local-video is display:none on that line), so a canvas left
// in #local-video would be invisible.
function snapshotHostForVideo(videoElement) {
    const ppcdn = document.getElementById('ppcdn-player');
    const local = document.getElementById('local-video');
    const active = videoElement || getActiveVideoElement();
    if (ppcdn && active && ppcdn.contains(active)) return ppcdn;
    if (local && active && local.contains(active)) return local;
    if (ppcdn && typeof pageCdnLine !== 'undefined' && pageCdnLine === 'ppcdn') return ppcdn;
    return local || (active && active.parentNode);
}

function getSnapshotCanvas(videoElement) {
    let canvas = document.getElementById('snapshot-canvas');
    if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.id = 'snapshot-canvas';
        canvas.style.position = 'absolute';
        canvas.style.top = '0';
        canvas.style.left = '0';
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        canvas.style.zIndex = '2'; 
        canvas.style.pointerEvents = 'none'; 
        canvas.style.objectFit = 'contain';
    }
    // Always attach to the active video area itself, not the player wrapper:
    // the wrapper is hidden in audio-only mode and would take the canvas with it.
    const parent = snapshotHostForVideo(videoElement);
    if (parent && canvas.parentNode !== parent) parent.appendChild(canvas);
    return canvas;
}

// Moves an already-pinned cover to the container the new player will draw
// into. Called after attachPlayer()/PpcdnPlayer.play() have switched players.
function reattachFrozenFrame() {
    if (!frozenFramePinned) return;
    const canvas = document.getElementById('snapshot-canvas');
    if (!canvas) return;
    const parent = snapshotHostForVideo(getActiveVideoElement());
    if (parent && canvas.parentNode !== parent) parent.appendChild(canvas);
}

function getActiveVideoElement() {
    // Prefer the CDN line that is actually on screen: ppcdn hides #local-video
    // and draws into #ppcdn-player, while the tencent line keeps #ppcdn-player
    // hidden with a stale <video> inside it. Falling back to the first <video>
    // in the document would capture the hidden line instead.
    const ppcdnHost = document.getElementById('ppcdn-player');
    const ppcdnVideo = ppcdnHost ? ppcdnHost.querySelector('video') : null;
    if (ppcdnHost && !ppcdnHost.hidden && ppcdnVideo) return ppcdnVideo;
    // TCPlayer may use the <video id="tx-player"> itself or wrap it (video.js).
    const tx = document.querySelector('#tx-player video') || document.getElementById('tx-player');
    if (tx && tx.tagName === 'VIDEO') return tx;
    return ppcdnVideo || document.querySelector('video');
}

// Returns true when the captured frame is essentially black. The first
// "playing" event often fires before a real frame is painted, and drawImage
// then yields transparent pixels that JPEG encodes as pure black.
function canvasLooksBlank(ctx, width, height) {
    try {
        const data = ctx.getImageData(0, 0, width, height).data;
        const step = Math.max(4, Math.floor((width * height) / 2000)) * 4;
        let samples = 0;
        let lit = 0;
        for (let i = 0; i < data.length; i += step) {
            samples++;
            if (data[i] > 12 || data[i + 1] > 12 || data[i + 2] > 12) lit++;
        }
        return samples === 0 || lit / samples < 0.01;
    } catch (err) {
        return false;
    }
}

async function captureAndStoreSnapshot(streamName, force) {
    const baseStream = normalizeSnapshotStreamName(streamName);
    if (!baseStream) return false;
    const now = Date.now();
    if (!force && now - lastSnapshotStoreAt < SNAPSHOT_STORE_INTERVAL_MS) return false;

    const vid = getActiveVideoElement();
    if (!vid || vid.videoWidth <= 0 || vid.videoHeight <= 0) return false;

    try {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, FALLBACK_SNAPSHOT_MAX_SIDE / Math.max(vid.videoWidth, vid.videoHeight));
        canvas.width = Math.max(1, Math.round(vid.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(vid.videoHeight * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
        if (canvasLooksBlank(ctx, canvas.width, canvas.height)) {
            return false;
        }
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        if (!dataUrl || !dataUrl.startsWith('data:image/jpeg;base64,')) return false;
        localStorage.setItem(FALLBACK_SNAPSHOT_STORAGE_KEY, JSON.stringify({
            streamName: baseStream,
            source: streamName,
            width: canvas.width,
            height: canvas.height,
            image: dataUrl,
            updatedAt: new Date().toISOString()
        }));
        lastSnapshotStoreAt = now;
        return true;
    } catch (err) {
        console.warn(`[Snapshot] local store failed: ${err && err.message ? err.message : err}`);
        return false;
    }
}

function startSnapshotStoreLoop(streamName) {
    stopSnapshotStoreLoop();
    const gen = snapshotStoreGen;
    // The first capture often runs before the first video frame exists
    // (videoWidth=0). Retry quickly until it succeeds; the regular 120s
    // interval below is only the fallback cadence.
    const retryDelays = [2000, 5000, 10000];
    const attempt = (retryIndex) => {
        captureAndStoreSnapshot(streamName, true).then(ok => {
            if (ok || gen !== snapshotStoreGen || retryIndex >= retryDelays.length) return;
            snapshotRetryTimer = setTimeout(() => {
                snapshotRetryTimer = null;
                attempt(retryIndex + 1);
            }, retryDelays[retryIndex]);
        });
    };
    attempt(0);
    snapshotStoreTimer = setInterval(() => {
        captureAndStoreSnapshot(streamName, false);
    }, SNAPSHOT_STORE_INTERVAL_MS);
}

function stopSnapshotStoreLoop() {
    snapshotStoreGen++;
    if (snapshotStoreTimer) {
        clearInterval(snapshotStoreTimer);
        snapshotStoreTimer = null;
    }
    if (snapshotRetryTimer) {
        clearTimeout(snapshotRetryTimer);
        snapshotRetryTimer = null;
    }
}

async function renderAudioFallbackSnapshot(streamName) {
    const videoElement = createVideoElementIfMissing() || getActiveVideoElement();
    if (!videoElement) return false;
    try {
        const raw = localStorage.getItem(FALLBACK_SNAPSHOT_STORAGE_KEY);
        if (!raw) throw new Error('local snapshot not found');
        const snapshot = JSON.parse(raw);
        if (!snapshot || !snapshot.image) throw new Error('local snapshot invalid');
        const image = await new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('snapshot image decode failed'));
            img.src = snapshot.image;
        });
        const canvas = getSnapshotCanvas(videoElement);
        const width = image.naturalWidth || snapshot.width || currentCanvasProfile.width || 720;
        const height = image.naturalHeight || snapshot.height || currentCanvasProfile.height || 1280;
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0, width, height);
        canvas.style.opacity = '1';
        canvas.style.display = 'block';
        // Audio-only keeps this frame as its permanent poster; the next video
        // playback explicitly unfreezes it.
        pinFrozenFrame();
        return true;
    } catch (err) {
        console.warn(`[Snapshot] audio fallback local snapshot unavailable: ${err && err.message ? err.message : err}`);
        return false;
    }
}

/**
 * 抓取当前视频帧并触发浏览器下载（单路播放页截图功能）。
 * 只在非 audio-only、视频有可读帧时可用。audio-only 或取帧失败返回 false。
 * @param {string} [label] 可选的文件名前缀，默认用当前流名/站点
 * @returns {boolean} 是否成功触发下载
 */
function downloadVideoSnapshot(label) {
    const vid = getActiveVideoElement();
    if (!vid || vid.videoWidth <= 0 || vid.videoHeight <= 0) {
        console.warn('[Snapshot] no playable video frame to capture.');
        return false;
    }

    try {
        const canvas = document.createElement('canvas');
        canvas.width = vid.videoWidth;
        canvas.height = vid.videoHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
        if (!dataUrl || !dataUrl.startsWith('data:image/jpeg;base64,')) {
            console.warn('[Snapshot] snapshot encode failed.');
            return false;
        }

        const streamName = (typeof ABRState !== 'undefined' && ABRState.currentStream)
            ? normalizeSnapshotStreamName(ABRState.currentStream)
            : label;
        const quality = (typeof ABRState !== 'undefined' && ABRState.currentStream)
            ? getStreamProfile(ABRState.currentStream)
            : null;
        const qualityLabel = quality ? getQualityKey(quality) : '';

        const now = new Date();
        const pad = n => String(n).padStart(2, '0');
        const timestamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
        const base = [streamName, qualityLabel, timestamp].filter(Boolean).join('_');
        const filename = `${base}.jpg`;

        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);

        return true;
    } catch (err) {
        console.warn(`[Snapshot] download failed: ${err && err.message ? err.message : err}`);
        return false;
    }
}

/* ------------------------
   录像（MediaRecorder）
   ------------------------ */
// Default; overwritten by initRecordDurationConfig() from the
// admin-configurable /api/settings/record-duration value on page load.
let RECORD_MAX_DURATION_MS = 60000;
const RECORD_CHUNK_INTERVAL_MS = 500;

let recorderState = {
    active: false,
    mediaRecorder: null,
    stream: null,
    chunks: [],
    startAt: 0,
    timer: null
};

function isRecordingActive() {
    return !!(recorderState.active && recorderState.mediaRecorder &&
        recorderState.mediaRecorder.state === 'recording');
}

function isRecordingSupported() {
    return !!(window.MediaRecorder && (HTMLMediaElement.prototype.captureStream ||
        HTMLMediaElement.prototype.mozCaptureStream));
}

function recorderCanCaptureVideo() {
    const vid = getActiveVideoElement();
    if (!vid) return false;
    // 兼容非标准实现：captureStream 可能不存在（Safari 等）
    if (typeof vid.captureStream !== 'function' && typeof vid.mozCaptureStream !== 'function') return false;
    if (!vid.videoWidth || !vid.videoHeight) return false;
    return true;
}

function recorderFileName(label) {
    const streamName = (typeof ABRState !== 'undefined' && ABRState.currentStream)
        ? normalizeSnapshotStreamName(ABRState.currentStream)
        : label;
    const quality = (typeof ABRState !== 'undefined' && ABRState.currentStream)
        ? getStreamProfile(ABRState.currentStream)
        : null;
    const qualityLabel = quality ? getQualityKey(quality) : '';
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const timestamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const base = [streamName, qualityLabel, timestamp].filter(Boolean).join('_');
    return `${base}.webm`;
}

function startRecording(label) {
    if (isRecordingActive()) return false;
    if (!isRecordingSupported()) {
        console.warn('[Record] MediaRecorder/captureStream unsupported in this browser.');
        return false;
    }
    if (!recorderCanCaptureVideo()) {
        console.warn('[Record] no playable video frame to record (audio-only or not playing).');
        return false;
    }

    const vid = getActiveVideoElement();
    try {
        const captureFn = typeof vid.captureStream === 'function' ? vid.captureStream : vid.mozCaptureStream;
        const stream = captureFn.call(vid);

        let mediaRecorder = null;
        const mimeCandidates = [
            'video/webm;codecs=vp8,opus',
            'video/webm;codecs=vp9,opus',
            'video/webm;codecs=vp8',
            'video/webm'
        ];
        for (const mime of mimeCandidates) {
            if (window.MediaRecorder.isTypeSupported(mime)) {
                try {
                    mediaRecorder = new MediaRecorder(stream, { mimeType: mime });
                    break;
                } catch (e) {}
            }
        }
        if (!mediaRecorder) mediaRecorder = new MediaRecorder(stream);

        recorderState.active = true;
        recorderState.mediaRecorder = mediaRecorder;
        recorderState.stream = stream;
        recorderState.chunks = [];
        recorderState.startAt = Date.now();

        mediaRecorder.addEventListener('dataavailable', function(event) {
            if (event.data && event.data.size > 0) recorderState.chunks.push(event.data);
        });
        mediaRecorder.addEventListener('stop', function() {
            finishRecording(label);
        });

        mediaRecorder.start(RECORD_CHUNK_INTERVAL_MS);

        recorderState.timer = setTimeout(function() {
            if (isRecordingActive()) stopRecording(label);
        }, RECORD_MAX_DURATION_MS);

        console.log(`[Record] started, max ${RECORD_MAX_DURATION_MS / 1000}s`);
        return true;
    } catch (err) {
        console.warn(`[Record] start failed: ${err && err.message ? err.message : err}`);
        cleanupRecordingStream();
        return false;
    }
}

function stopRecording(label) {
    if (!isRecordingActive()) return false;
    try {
        recorderState.mediaRecorder.stop();
    } catch (err) {
        console.warn(`[Record] stop failed: ${err && err.message ? err.message : err}`);
        cleanupRecordingStream();
        recorderState.active = false;
        return false;
    }
    // 停止 stream 轨道由 finishRecording（stop 事件）后统一清理
    return true;
}

function finishRecording(label) {
    const chunks = recorderState.chunks;
    const duration = Date.now() - recorderState.startAt;
    const mediaRecorder = recorderState.mediaRecorder;
    cleanupRecordingStream();

    if (!chunks.length) {
        console.warn('[Record] no data recorded, skip download.');
        return;
    }

    try {
        const type = (mediaRecorder && mediaRecorder.mimeType) || 'video/webm';
        const blob = new Blob(chunks, { type: type });
        const filename = recorderFileName(label);
        const url = URL.createObjectURL(blob);

        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function() { URL.revokeObjectURL(url); }, 3000);

        console.log(`[Record] downloaded ${filename} (${(blob.size / 1024).toFixed(1)} KB, ${(duration / 1000).toFixed(1)}s)`);
    } catch (err) {
        console.warn(`[Record] download failed: ${err && err.message ? err.message : err}`);
    }
}

function cleanupRecordingStream() {
    if (recorderState.timer) {
        clearTimeout(recorderState.timer);
        recorderState.timer = null;
    }
    if (recorderState.stream) {
        // Do NOT call track.stop() here: per the captureStream() spec, when
        // the source <video> is playing a live MediaStream (srcObject, as
        // TCPlayer's WebRTC provider sets it - not a file/URL source),
        // captureStream() returns the SAME MediaStreamTrack objects, not
        // clones. Stopping them here would also stop the live WebRTC
        // track and kill the live view, not just the recording - this was
        // exactly why recording used to leave playback stopped/frozen
        // afterwards. Just drop our reference to the MediaStream; the
        // tracks themselves keep running as part of live playback.
        recorderState.stream = null;
    }
    recorderState.mediaRecorder = null;
    recorderState.chunks = [];
    recorderState.active = false;
}

function toggleRecording(label) {
    if (isRecordingActive()) {
        stopRecording(label);
        return false;
    }
    return startRecording(label);
}

// Keeps the current cover up until an explicit unfreezeLastFrame() call.
function pinFrozenFrame() {
    frozenFramePinned = true;
    if (frozenFrameGuardTimer) {
        clearTimeout(frozenFrameGuardTimer);
        frozenFrameGuardTimer = null;
    }
    if (frozenFrameAutoRevealTimer) {
        clearTimeout(frozenFrameAutoRevealTimer);
        frozenFrameAutoRevealTimer = null;
    }
}

// ppcdn switches simulcast layers inside the same <video>, so there is no new
// `playing` event to wait for. Reveal the cover after a short moment instead;
// the SDK's onTracksInfo callback can reveal it sooner.
function scheduleFrameReveal(delayMs) {
    if (frozenFrameAutoRevealTimer) clearTimeout(frozenFrameAutoRevealTimer);
    frozenFrameAutoRevealTimer = setTimeout(function () {
        frozenFrameAutoRevealTimer = null;
        if (!frozenFramePinned) return;
        unfreezeLastFrame();
    }, delayMs || 900);
}

// Captures the frame that is still on screen and covers the player with it.
// Must be called BEFORE the player is destroyed/recreated: a quality switch
// tears the <video> down, so any later capture would only see black.
// options.permanent keeps the cover until unfreezeLastFrame() (audio-only).
function freezeLastFrame(options) {
    const vid = getActiveVideoElement();
    if (!vid || vid.videoWidth === 0) return false;
    const canvas = getSnapshotCanvas(vid);
    // Fixed canvas size (fwh = 1280x720, fwv = 720x1280) rather than the live
    // video's dimensions, so the frozen frame matches the fixed layout.
    const streamName = (typeof ABRState !== 'undefined' && ABRState.currentStream) || '';
    const profile = updateCanvasProfile(streamName);
    canvas.width = profile.width;
    canvas.height = profile.height;
    const ctx = canvas.getContext('2d');
    try {
        ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
    } catch (err) {
        console.warn('[UI] freeze frame capture failed:', err && err.message ? err.message : err);
        return false;
    }
    canvas.style.opacity = '1';
    canvas.style.display = 'block';
    pinFrozenFrame();
    const permanent = !!(options && options.permanent);
    if (!permanent) {
        frozenFrameGuardTimer = setTimeout(function () {
            frozenFrameGuardTimer = null;
            if (!frozenFramePinned) return;
            console.warn('[UI] Frozen frame guard expired; revealing player.');
            unfreezeLastFrame();
        }, FROZEN_FRAME_GUARD_MS);
    }
    console.log('[UI] Last frame frozen on canvas.');
    return true;
}

function unfreezeLastFrame() {
    frozenFramePinned = false;
    if (frozenFrameGuardTimer) {
        clearTimeout(frozenFrameGuardTimer);
        frozenFrameGuardTimer = null;
    }
    if (frozenFrameAutoRevealTimer) {
        clearTimeout(frozenFrameAutoRevealTimer);
        frozenFrameAutoRevealTimer = null;
    }
    const canvas = document.getElementById('snapshot-canvas');
    if (canvas && canvas.style.display !== 'none') {
        canvas.style.opacity = '0';
        setTimeout(() => {
            // A newer freeze may have taken over while the fade was running.
            if (frozenFramePinned) return;
            canvas.style.display = 'none';
            if(canvas.parentNode) canvas.parentNode.removeChild(canvas);
            console.log('[UI] Canvas removed, new stream visible.');
        }, 350);
    }
}

// Resets the canvas state between plays/modes so one session's frozen frame or
// fixed layout can't leak into the next (especially Auto <-> Manual). A pinned
// cover survives: it belongs to the switch that is currently in flight.
function clearCanvas() {
    const canvas = document.getElementById('snapshot-canvas');
    if (frozenFramePinned) return;
    if (canvas && canvas.parentNode) {
        canvas.parentNode.removeChild(canvas);
    }
    currentCanvasProfile = buildCanvasProfile(720, 1280);
    const container = document.getElementById('local-video');
    if (container) {
        container.style.setProperty('--video-aspect-w', 720);
        container.style.setProperty('--video-aspect-h', 1280);
        container.style.setProperty('--video-max-width', '720px');
    }
}

/* ------------------------
   API helpers
   ------------------------ */
let tickRound = 70000;
async function ApiPostStartPlay(webrtcSource, isSucceed, reason, loadTime, intervalFromLastPlay, canHevc) {
    try {
        await initStatApiConfig();
        if (shouldSkipStatApiPost('play/start')) return;
        tickRound++;
        const profile = currentCanvasProfile;
        const response = await fetch(statApiURL(CONFIG_API.API_START_PLAY_URL), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer 123@VideoStat' },
            body: JSON.stringify({
                "gameTypeId": "pick2win10001",
                "gameUserId": "TEST1000",
                "gameRound": `Round2025120${tickRound}`,
                "streamName": getStreamNameFromUrl(webrtcSource),
                "cdnName": getDomainFromUrlRegex(webrtcSource),
                "protocol": "webrtc",
                "quality": profile.quality,
                "canHevc": canHevc,
                "userAgent": navigator.userAgent,
                "isSucceed": isSucceed,
                "reason": reason,
                "intervalFromLastPlay": intervalFromLastPlay,
                "waitMiliTime": loadTime,
                "retryCount": 0
            })
        });
        if (!response.ok) throw new Error(`HTTP error: ${response.status}`);
        await response.json();
    } catch (err) { console.error('ApiPostStartPlay error', err && err.message); }
}

async function ApiPostEndPlay(webrtcSource, playDuration) {
    try {
        await initStatApiConfig();
        if (shouldSkipStatApiPost('play/end')) return;
        const response = await fetch(statApiURL(CONFIG_API.API_STOP_PLAY_URL), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer 123@VideoStat' },
            body: JSON.stringify({
                "gameTypeId": "pick2win10001",
                "gameUserId": "TEST1000",
                "gameRound": `Round2025120${tickRound}`,
                "streamName": getStreamNameFromUrl(webrtcSource),
                "cdnName": getDomainFromUrlRegex(webrtcSource),
                "playDuration": playDuration
            })
        });
        if (!response.ok) throw new Error(`HTTP error: ${response.status}`);
        await response.json();
    } catch (err) { console.error('ApiPostEndPlay error', err && err.message); }
}

async function ApiPostPlayLag(webrtcSource, lagDuration) {
    try {
        await initStatApiConfig();
        if (shouldSkipStatApiPost('lag')) return;
        const response = await fetch(statApiURL(CONFIG_API.API_PLAY_LAG_URL), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer 123@VideoStat' },
            body: JSON.stringify({
                "gameTypeId": "pick2win10001",
                "gameUserId": "TEST1000",
                "gameRound": `Round2025120${tickRound}`,
                "streamName": getStreamNameFromUrl(webrtcSource),
                "cdnName": getDomainFromUrlRegex(webrtcSource),
                "lagDuration": lagDuration
            })
        });
        if (!response.ok) throw new Error(`HTTP error: ${response.status}`);
        await response.json();
    } catch (err) { console.error('ApiPostPlayLag error', err && err.message); }
}

const __modules = Object.create(null);

const __cache = Object.create(null);

// Use the DNS-only STUN host, not the Cloudflare-fronted ppcenter API host.
const PLATFORM_STUN_URL = 'stun:stun.pp-cdn.org:3478';

const playbackDebug = new URLSearchParams(globalThis.location?.search).getAll('debug').includes('verbose');
function playbackDebugLog(...args) {
  if (playbackDebug) console.log(...args);
}

function __require(id) {
  const cached = __cache[id];
  if (cached) return cached.exports;
  const factory = __modules[id];
  if (!factory) throw new Error('pplayer-sdk: unknown module ' + id);
  const module = { exports: {} };
  __cache[id] = module;
  factory(module, module.exports, __require);
  return module.exports;
}

__modules["/pplayer.js"] = function (module, exports, __require) {
const STYLE_ID = 'pplayer-sdk-style';
const ROOT_CLASS = 'pplayer-sdk-root';
const STATS_CLASS = 'pplayer-sdk-stats';

const SDK_STYLE = `
.pplayer-sdk-root{position:relative;width:100%;height:100%;background:#000;overflow:hidden;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif}
.pplayer-sdk-root.pplayer-sdk-aspect{height:auto;aspect-ratio:16/9}
.pplayer-sdk-root>video{display:block;width:100%;height:100%;object-fit:contain;background:#000}
.pplayer-sdk-controls{display:none!important}
.pplayer-sdk-stats{position:absolute;top:10px;right:10px;width:min(320px,calc(100% - 20px));max-height:calc(100% - 20px);background:rgba(0,0,0,.85);border:1px solid #444;padding:10px;border-radius:6px;overflow-y:auto;font-size:13px;font-family:monospace;color:#fff;box-shadow:0 4px 6px rgba(0,0,0,.3);z-index:2}
.pplayer-sdk-stats.collapsed{display:none!important}
.pplayer-sdk-stats .stat-group{margin-bottom:15px}
.pplayer-sdk-stats .stat-title{color:#00bcd4;font-weight:bold;border-bottom:1px dashed #555;margin-bottom:5px;padding-bottom:3px}
.pplayer-sdk-stats .stat-row{display:flex;justify-content:space-between;margin-bottom:3px}
.pplayer-sdk-stats .stat-key{color:#aaa}
.pplayer-sdk-stats .stat-val{color:#fff;font-weight:bold}
.pplayer-sdk-stats .stat-val.good{color:#28a745}
.pplayer-sdk-stats .stat-val.warn{color:#ffc107}
.pplayer-sdk-stats .stat-val.bad{color:#dc3545}
.pplayer-sdk-ws-status{display:none!important}
`;

let singleton = null;

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = SDK_STYLE;
  document.head.appendChild(style);
}

function createElement(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'className') node.className = value;
    else if (key === 'textContent') node.textContent = value;
    else if (key === 'style' && value && typeof value === 'object') Object.assign(node.style, value);
    else if (value !== undefined && value !== null && value !== false) {
      node.setAttribute(key, value === true ? '' : value);
    }
  }
  for (const child of children) node.appendChild(child);
  return node;
}

function resolveContainer(target) {
  if (!target) return document.body;
  if (typeof target === 'string') {
    const found = document.querySelector(target);
    if (!found) throw new Error(`PPPlayer container not found: ${target}`);
    return found;
  }
  if (target instanceof Element) return target;
  throw new Error('PPPlayer container must be a selector or an Element');
}

function toCssSize(value) {
  if (value === null || value === undefined || value === '') return '';
  return typeof value === 'number' ? `${value}px` : String(value);
}

function applyViewport(root, video, options = {}) {
  if (!root || !video) return;
  const has = (key) => Object.prototype.hasOwnProperty.call(options, key);
  const hasHeight = has('height') &&
    options.height !== null && options.height !== undefined && options.height !== '';
  if (has('width')) root.style.width = toCssSize(options.width);
  if (has('height')) root.style.height = toCssSize(options.height);
  if (has('aspectRatio')) {
    const ratio = (options.aspectRatio === null || options.aspectRatio === undefined || options.aspectRatio === '')
      ? '' : String(options.aspectRatio);
    root.style.aspectRatio = ratio;
    if (!hasHeight) root.style.height = ratio ? 'auto' : '';
  }
  const fit = has('fit') ? options.fit : options.objectFit;
  if (fit !== undefined) video.style.objectFit = fit === null || fit === '' ? '' : String(fit);
}

function mountPlayer(container, options) {
  ensureStyle();

  const root = createElement('div', { className: ROOT_CLASS });

  const video = createElement('video', {
    id: 'player-container-id',
    autoplay: true,
    playsinline: true,
    muted: true,
  });
  // Set the live muted state before the first play() call.
  video.muted = true;
  if (options.controls !== false) video.setAttribute('controls', '');

  if (!options.height && !(container.clientHeight > 0)) {
    root.classList.add('pplayer-sdk-aspect');
  }
  applyViewport(root, video, options);
  if (options.viewport && typeof options.viewport === 'object') {
    applyViewport(root, video, options.viewport);
  }

  const stats = createElement('div', {
    id: 'stats',
    className: `${STATS_CLASS} collapsed`,
  });
  stats.appendChild(createElement('div', {
    textContent: 'Waiting for stream...',
    style: { color: '#888', textAlign: 'center' },
  }));

  const controls = createElement('div', { className: 'pplayer-sdk-controls' });
  const streamInput = createElement('input', { id: 'streamInput', type: 'text' });
  const p2pCheckbox = createElement('input', { id: 'p2pCheckbox', type: 'checkbox', checked: true });
  const layerSelect = createElement('select', { id: 'layerSelect' });
  const wsStatus = createElement('span', { id: 'wsStatus', className: 'pplayer-sdk-ws-status' });
  const buttonIds = [
    'startPlay', 'stopPlay', 'videoPauseBtn', 'audioPauseBtn',
    'muteBtn', 'snapshotBtn', 'recordBtn', 'fullscreenBtn', 'statsToggleBtn',
  ];
  const buttons = buttonIds.map((id) => createElement('button', { id, type: 'button', textContent: id }));

  controls.appendChild(streamInput);
  controls.appendChild(p2pCheckbox);
  controls.appendChild(layerSelect);
  controls.appendChild(wsStatus);
  buttons.forEach((button) => controls.appendChild(button));

  root.appendChild(video);
  root.appendChild(stats);
  root.appendChild(controls);
  container.appendChild(root);

  return { root, video, stats, controls };
}

class PPPlayer {
  static async create(options = {}) {
    const player = new PPPlayer(options);
    await player.ready;
    return player;
  }

  constructor(options = {}) {
    if (singleton && !singleton.destroyed) {
      throw new Error('PPPlayer supports one instance per page');
    }
    if (document.querySelector(`.${ROOT_CLASS}`)) {
      throw new Error('PPPlayer is already mounted on this page');
    }
    this.options = { ...options };
    this.container = resolveContainer(options.container);
    this.root = null;
    this.video = null;
    this.stats = null;
    this.api = null;
    this.destroyed = false;
    singleton = this;
    this.ready = this._init();
  }

  async _init() {
    if (typeof window === 'undefined') {
      throw new Error('PPPlayer requires a browser environment');
    }
    const mounted = mountPlayer(this.container, this.options);
    this.root = mounted.root;
    this.video = mounted.video;
    this.stats = mounted.stats;

    window.__PPPLAYER_SDK__ = true;
    window.pplayer = Object.assign(window.pplayer || {}, {
      config: {
        ...(window.pplayer?.config || {}),
        ...(this.options.natProbe !== undefined ? { natProbe: this.options.natProbe } : {}),
        ...(this.options.natProbeGraceMs !== undefined ? { natProbeGraceMs: this.options.natProbeGraceMs } : {}),
        ...(this.options.tokenCache !== undefined ? { tokenCache: this.options.tokenCache } : {}),
        ...(this.options.telemetry !== undefined ? { telemetry: this.options.telemetry } : {}),
        ...(this.options.telemetryUrl ? { telemetryUrl: this.options.telemetryUrl } : {}),
      },
    });
    __require("/main.js");
    this.api = window.pplayer;

    if (typeof this.options.onTracksInfo === 'function') {
      this.api.onTracksInfo = (tracks, activeId) => {
        try { this.options.onTracksInfo(tracks, activeId); } catch (error) {
          console.warn('[pplayer] onTracksInfo callback failed:', error);
        }
      };
    }
    if (typeof this.options.onFrameTimestamp === 'function') {
      this.api.onFrameTimestamp = this.options.onFrameTimestamp;
    }
    if (typeof this.options.onHeavyLag === 'function') {
      this.api.onHeavyLag = this.options.onHeavyLag;
    }
    if (typeof this.options.onPlaybackLag === 'function') {
      this.api.onPlaybackLag = this.options.onPlaybackLag;
    }
    if (typeof this.options.onPlaySessionStart === 'function') {
      this.api.onPlaySessionStart = this.options.onPlaySessionStart;
    }
    if (typeof this.options.onPlaySessionEnd === 'function') {
      this.api.onPlaySessionEnd = this.options.onPlaySessionEnd;
    }
    if (typeof this.options.onReady === 'function') {
      this.options.onReady(this);
    }
    return this;
  }

  _call(method, ...args) {
    return this.ready.then(() => {
      const fn = this.api && this.api[method];
      if (typeof fn !== 'function') {
        throw new Error(`PPPlayer API is not available: ${method}`);
      }
      return fn(...args);
    });
  }

  play(options) {
    return this._call('play', options);
  }

  preconnect(options) {
    return this._call('preconnect', options);
  }

  switch_quality(target) {
    return this._call('switch_quality', target);
  }

  connect_p2p(enabled = true) {
    return this._call('connect_p2p', enabled);
  }

  exit(options = {}) {
    return this._call('exit', options);
  }

  pause_video(paused = true) {
    return this._call('pause_video', paused);
  }

  resume_video() {
    return this.pause_video(false);
  }

  pause_audio(paused = true) {
    return this._call('pause_audio', paused);
  }

  resume_audio() {
    return this.pause_audio(false);
  }

  mute() {
    return this._call('mute');
  }

  unmute() {
    return this._call('unmute');
  }

  snapshot() {
    return this._call('snapshot');
  }

  record() {
    return this._call('record');
  }

  fullscreen() {
    return this._call('fullscreen');
  }

  show_statistics() {
    return this._call('show_statistics');
  }

  hide_statistics() {
    return this._call('hide_statistics');
  }

  get_tracks() {
    return this._call('get_tracks');
  }

  get_state() {
    return this._call('get_state');
  }

  set_viewport(options = {}) {
    return this.ready.then(() => {
      applyViewport(this.root, this.video, options);
      return this.get_viewport();
    });
  }

  get_viewport() {
    return this.ready.then(() => ({
      width: this.root.style.width || null,
      height: this.root.style.height || null,
      aspectRatio: this.root.style.aspectRatio || null,
      fit: this.video.style.objectFit || 'contain',
      clientWidth: this.root.clientWidth,
      clientHeight: this.root.clientHeight,
      videoWidth: this.video.videoWidth,
      videoHeight: this.video.videoHeight,
    }));
  }

  switchQuality(target) {
    return this.switch_quality(target);
  }

  connectP2P(enabled = true) {
    return this.connect_p2p(enabled);
  }

  setViewport(options = {}) {
    return this.set_viewport(options);
  }

  getViewport() {
    return this.get_viewport();
  }

  pauseVideo(paused = true) {
    return this.pause_video(paused);
  }

  resumeVideo() {
    return this.resume_video();
  }

  pauseAudio(paused = true) {
    return this.pause_audio(paused);
  }

  resumeAudio() {
    return this.resume_audio();
  }

  showStatistics() {
    return this.show_statistics();
  }

  hideStatistics() {
    return this.hide_statistics();
  }

  destroy() {
    if (this.destroyed) return Promise.resolve();
    this.destroyed = true;
    return this._call('exit', { force: true }).catch(() => {}).then(() => {
      if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
      if (singleton === this) singleton = null;
    });
  }
}

if (typeof window !== 'undefined') {
  window.PPPlayer = PPPlayer;
}



exports["default"] = PPPlayer;
exports["PPPlayer"] = PPPlayer;
};

__modules["/main.js"] = function (module, exports, __require) {
// main.js - Adapted for tx UI
// Supports both tx HTML (#player-container-id, #quality-select)
// and legacy mmx HTML (#video, #layerSelect)

const { MMXControlClient, MediaMTXWebRTCReader, ABR_REASON_AUTO_BANDWIDTH,
    readRememberedIceTransport, rememberIceTransport } = __require("/ppplayer.mjs");
const { ABREngine } = __require("/abr-engine.mjs");
const { attachSeiTimestampReader, attachPassthroughTransform } = __require("/sei-timestamp.mjs");
const { selectPlaybackCodec } = __require("/codec-capability.mjs");
const { TimeSync } = __require("/time-sync.mjs");
const { parsePlayRequest, requestPlayDecision, requestPlayDecisionWithRetry, validatePlayDecision } = __require("/play-request.mjs");
const { buildEdgeWhepUrl } = __require("/edge-url.mjs");
const { isPlatformWhepUrl, isWhepUrl, looksLikeUrl, WHEP_ONLY_MESSAGE } = __require("/whep-url.mjs");
const { createDirectP2PPlayback, createPlaybackRace, startPlaybackFromDecision } = __require("/play-decision-runner.mjs");
const { gatherNatProbe, submitNatProbe } = __require("/nat-probe.mjs");
const { isValidObsTimestampMessage, computeDelayMs } = __require("/obs-timestamp.mjs");
const { parseBufferMs, applyPlayoutBuffer, DEFAULT_BUFFER_MS } = __require("/buffer-config.mjs");
const { CatchUpController, DEFAULT_TARGET_MS } = __require("/catchup-controller.mjs");
const { StallWatchdog } = __require("/stall-watchdog.mjs");
const { LagTracker, DEFAULT_LAG_THRESHOLD_MS } = __require("/lag-tracker.mjs");

// Edge SDP budget: the 1440p publish's top H264 layer is 5000 kbps now, so
// the old fixed 2500 no longer described the stream.
const EDGE_MAX_BITRATE_KBPS = 5000;
// P2P has no server-side ABR. Cap the directly-pulled Simulcast layer so a
// constrained direct link doesn't stay on the 5000 kbps top layer forever.
const P2P_MAX_BITRATE_KBPS = 3000;

const video = document.getElementById('player-container-id') || document.getElementById('video');
const statsContainer = document.querySelector('#local-video .stat ul') || document.getElementById('stats');
const layerSelect = document.getElementById('quality-select') || document.getElementById('layerSelect');
const wsStatusDot = document.getElementById('wsStatus');
const streamInputEl = document.getElementById('streamInput');
(() => {
    if (!wsStatusDot) {
        const dot = document.createElement('span');
        dot.id = 'wsStatus';
        dot.style.cssText = 'position:fixed;top:10px;right:10px;width:12px;height:12px;border-radius:50%;z-index:9999';
        document.body.appendChild(dot);
    }
})();

// Defaults for the "opened with no parameters" case - the console homepage's
// "open demo" button links to the bare page (HomePage.tsx). Overridable with
// ?ppcenter=&appId=&streamName=, or by editing the Stream box (whose demo
// default value lives in index.html).
const DEFAULT_PPCENTER = 'https://api.pp-cdn.org';

// Manual stream entry (the Stream box in index.html). A user types
// "appId/streamName" and optionally a trailing codec ("/h264" or "/hevc"); a
// codec, when present, overrides the browser-capability auto-selection for the
// edge WHEP path (the P2P path is always H264). manualStream holds the parsed
// box for the active session; lastStartManual remembers whether the current
// session came from the box, so a watchdog restart replays the same source.
let manualStream = null;
let lastStartManual = false;

// Parses the Stream box into { appId, streamName, codec }. codec is '' when
// omitted. Returns null when it does not carry both an appId and a streamName.
function parseStreamInput(raw) {
    // The box takes appId/streamName only; a pasted URL is not a stream id.
    if (looksLikeUrl(raw)) return null;
    const parts = String(raw || '').trim().replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const appId = parts[0];
    const streamName = parts[1];
    if (!appId || !streamName) return null;
    const codec = parts.slice(2)
        .map((p) => p.toLowerCase())
        .find((p) => p === 'h264' || p === 'hevc') || '';
    return { appId, streamName, codec };
}

// Prefills the Stream box so a signed link / ?url= preview shows what is
// playing; the box then doubles as a "play a different stream" entry point.
// The bare page keeps the demo default baked into index.html.
function prefillStreamInput() {
    if (!streamInputEl) return;
    const params = new URLSearchParams(window.location.search);
    const urlParam = (params.get('url') || '').trim();
    if (urlParam) {
        const { appId, streamName } = parseWhepStreamInfo(urlParam);
        const codec = (urlParam.match(/\/(h264|hevc)\/whep(?:\?|$)/) || [])[1] || '';
        if (appId && streamName) streamInputEl.value = [appId, streamName, codec].filter(Boolean).join('/');
        return;
    }
    const appId = (params.get('appId') || '').trim();
    const streamName = (params.get('streamName') || '').trim();
    if (appId && streamName) {
        const codec = (params.get('codec') || '').trim().toLowerCase();
        streamInputEl.value = [appId, streamName, (codec === 'h264' || codec === 'hevc') ? codec : '']
            .filter(Boolean).join('/');
    }
}

const DEFAULT_NAT_PROBE_GRACE_MS = 800;
// A TCP retry at startup needs both high UDP RTT and spare capacity on
// the selected pair. TCP loss recovery can add delay on a congested link.
const DEFAULT_TCP_FALLBACK_RTT_MS = 300;
const TCP_FALLBACK_MIN_INCOMING_BPS = 2_500_000;
// Mid-session escape hatch: even a connected UDP pair can become unusable
// (very high media RTT). Two consecutive 1Hz samples above this renegotiate
// the existing WHEP session over the edge's TCP listener.
const MEDIA_RTT_TCP_RECONNECT_MS = 2000;
const MEDIA_RTT_TCP_CONFIRMATIONS = 2;
const TOKEN_CACHE_MARGIN_MS = 30000;
const viewerTokenCache = new Map();
let natProbeGraceMs = DEFAULT_NAT_PROBE_GRACE_MS;
let startupSequence = 0;
let startupTrace = null;

function sdkConfig() {
    if (typeof window === 'undefined') return {};
    if (!window.pplayer) window.pplayer = {};
    if (!window.pplayer.config) window.pplayer.config = {};
    return window.pplayer.config;
}

function clampNatProbeGrace(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_NAT_PROBE_GRACE_MS;
    return Math.max(0, Math.min(5000, Math.round(n)));
}

function clampTcpFallbackRtt(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_TCP_FALLBACK_RTT_MS;
    return Math.max(50, Math.min(5000, Math.round(n)));
}

(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const cfg = sdkConfig();
    if (params.get('natProbe') !== null) {
        cfg.natProbe = params.get('natProbe') !== '0' && params.get('natProbe') !== 'false';
    }
    if (params.get('natProbeGraceMs') !== null) {
        cfg.natProbeGraceMs = clampNatProbeGrace(params.get('natProbeGraceMs'));
    }
    if (params.get('tokenCache') !== null) {
        cfg.tokenCache = params.get('tokenCache') !== '0' && params.get('tokenCache') !== 'false';
    }
    if (params.get('tcpFallbackRttMs') !== null) {
        cfg.tcpFallbackRttMs = clampTcpFallbackRtt(params.get('tcpFallbackRttMs'));
    }
    if (params.get('telemetry') !== null) {
        cfg.telemetry = params.get('telemetry') !== '0' && params.get('telemetry') !== 'false';
    }
    if (params.get('telemetryUrl')) {
        cfg.telemetryUrl = params.get('telemetryUrl');
    }
})();

function startupBegin() {
    stopStartupMediaStats(startupTrace);
    startupTrace = {
        id: ++startupSequence,
        startedAt: typeof performance !== 'undefined' ? performance.now() : Date.now(),
        marks: new Map(),
        peerCount: 0,
        videoFrames: new Map(),
        statsTimer: null,
        statsPC: null,
        finished: false,
    };
    return startupTrace;
}

function startupMark(name, extra = '', trace = startupTrace, since = '', timestamp) {
    if (!trace || trace !== startupTrace || trace.finished || trace.marks.has(name)) return;
    const now = Number.isFinite(timestamp) ? timestamp
        : typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsed = now - trace.startedAt;
    const start = trace.marks.get(since);
    const duration = start === undefined ? '' : ` duration=${Math.round(elapsed - start)}ms since=${since}`;
    trace.marks.set(name, elapsed);
    playbackDebugLog(`[Startup] ${name} +${Math.round(elapsed)}ms (run=${trace.id}${duration})${extra ? ` ${extra}` : ''}`);
    if (name === 'first-frame') {
        stopStartupMediaStats(trace);
        trace.finished = true;
        const marks = playbackDebug ? [...trace.marks] : ['decision', 'pc-connected']
            .filter(key => trace.marks.has(key)).map(key => [key, trace.marks.get(key)]);
        const parts = marks.map(([key, value]) => `, ${key}=+${Math.round(value)}ms`);
        console.log(`[Startup] total ${Math.round(elapsed)}ms (run=${trace.id}${parts.join('')})`);
    }
}

function recordStartupVideoFrame(frame, prefix, trace) {
    if (!trace || trace !== startupTrace || trace.finished) return;
    const now = performance.now();
    let rtpTimestamp = frame.timestamp;
    try {
        const metadata = frame.getMetadata?.();
        if (Number.isFinite(metadata?.rtpTimestamp)) rtpTimestamp = metadata.rtpTimestamp;
    } catch { /* Legacy encoded streams still expose the RTP timestamp directly. */ }
    const label = Number.isFinite(rtpTimestamp) ? `rtp=${rtpTimestamp}` : '';
    startupMark(prefix + 'video-frame-received', label, trace, prefix + 'dtls-video-connected', now);
    if (frame.type === 'key') {
        startupMark(prefix + 'video-keyframe-received', label, trace, prefix + 'dtls-video-connected', now);
    }
    if (Number.isFinite(rtpTimestamp)) {
        trace.videoFrames.set(rtpTimestamp, { at: now, type: frame.type });
        if (trace.videoFrames.size > 120) trace.videoFrames.delete(trace.videoFrames.keys().next().value);
    }
}

function recordStartupPresentation(now, metadata, trace) {
    if (!trace || trace !== startupTrace || trace.finished) return;
    const encoded = trace.videoFrames.get(metadata.rtpTimestamp);
    const receiveTime = metadata.receiveTime;
    const presentationTime = metadata.presentationTime;
    if (Number.isFinite(receiveTime) && receiveTime >= trace.startedAt && receiveTime <= now) {
        startupMark('presented-frame-received', 'source=frame-metadata', trace, '', receiveTime);
    }
    if (encoded) {
        startupMark('presented-frame-encoded', `rtp=${metadata.rtpTimestamp} type=${encoded.type}`,
            trace, 'presented-frame-received', encoded.at);
    }
    if (Number.isFinite(presentationTime) && presentationTime >= trace.startedAt && presentationTime <= now) {
        startupMark('presented-frame-composited', 'source=frame-metadata', trace,
            encoded ? 'presented-frame-encoded' : 'presented-frame-received', presentationTime);
    }
    const details = [`matched-encoded-frame=${!!encoded}`];
    const durations = {
        'decoder-processing': Number.isFinite(metadata.processingDuration) ? metadata.processingDuration * 1000 : NaN,
        'receive-to-compositor': presentationTime - receiveTime,
        'callback-after-compositor': now - presentationTime,
        'compositor-to-expected-display': metadata.expectedDisplayTime - presentationTime,
    };
    for (const [name, value] of Object.entries(durations)) {
        if (Number.isFinite(value) && value >= 0) details.push(`${name}=${value.toFixed(1)}ms`);
    }
    if (Number.isFinite(metadata.rtpTimestamp)) details.push(`rtp=${metadata.rtpTimestamp}`);
    startupMark('first-frame-detail', details.join(' '), trace);
}

function stopStartupMediaStats(trace) {
    if (!trace) return;
    if (trace.statsTimer !== null) clearTimeout(trace.statsTimer);
    trace.statsTimer = null;
    trace.statsPC = null;
}

// Observe the first decoded frame with bounded polling. These marks are
// observations with a nominal 100ms resolution, not decoder event timestamps.
function startStartupMediaStats(pc, trace = startupTrace) {
    if (!pc || !trace || trace !== startupTrace || trace.finished || trace.statsPC === pc) return;
    stopStartupMediaStats(trace);
    trace.statsPC = pc;
    const startedAt = performance.now();
    const active = () => trace === startupTrace && !trace.finished && trace.statsPC === pc;
    const sample = async () => {
        if (!active() || pc.connectionState === 'closed') return;
        let decoded = false;
        try {
            const stats = await pc.getStats();
            if (!active()) return;
            stats.forEach(report => {
                if (report.type !== 'inbound-rtp' || report.kind !== 'video') return;
                if (report.packetsReceived > 0) {
                    startupMark('video-first-packet-observed', 'sampling=100ms', trace, 'pc-connected');
                }
                if (report.framesDecoded > 0) {
                    decoded = true;
                    const details = [`sampling=100ms frames=${report.framesDecoded}`];
                    if (Number.isFinite(report.keyFramesDecoded)) details.push(`keyframes=${report.keyFramesDecoded}`);
                    if (Number.isFinite(report.totalDecodeTime)) details.push(`total-decode=${(report.totalDecodeTime * 1000).toFixed(1)}ms`);
                    if (report.jitterBufferEmittedCount > 0 && Number.isFinite(report.jitterBufferDelay)) {
                        details.push(`jitter-buffer-avg=${(report.jitterBufferDelay * 1000 / report.jitterBufferEmittedCount).toFixed(1)}ms`);
                    }
                    startupMark('video-first-decode-observed', details.join(' '), trace, 'media-attached');
                }
            });
        } catch { /* Unsupported or closing peers cannot affect playback. */ }
        if (!active()) return;
        if (decoded || performance.now() - startedAt >= 10000) {
            stopStartupMediaStats(trace);
        } else {
            trace.statsTimer = setTimeout(sample, 100);
        }
    };
    sample();
}

function tokenCacheKey(ppcenter, appId, streamName) {
    return `${ppcenter}|${appId}|${streamName}`;
}

function clearViewerTokenCache(ppcenter, appId, streamName) {
    viewerTokenCache.delete(tokenCacheKey(ppcenter, appId, streamName));
}

function shouldAttemptP2P(codec) {
    return preferP2P() && codec !== 'hevc' && sdkConfig().natProbe !== false;
}

// Mints a short-lived viewer token from appId+streamName via ppcenter's open
// POST /v1/play/link (no appSecret in the browser), so a bare/`?appId=` page
// can go through the normal ppcenter -> P2P/edge flow.
async function mintViewerToken(ppcenter, appId, streamName, { force = false, decision, signal } = {}) {
    const cacheEnabled = sdkConfig().tokenCache !== false;
    const key = tokenCacheKey(ppcenter, appId, streamName);
    if (cacheEnabled) {
        const cached = viewerTokenCache.get(key);
        if (!force && cached && cached.expiresAtMs > Date.now() + TOKEN_CACHE_MARGIN_MS) {
            return {
                txTime: cached.txTime,
                txSecret: cached.txSecret,
                expiresAt: cached.expiresAt,
                cached: true,
            };
        }
        if (cached) viewerTokenCache.delete(key);
    }

    const resp = await fetch(new URL('/v1/play/link', ppcenter).toString(), {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appId, streamName, decision }),
    });
    let body = null;
    try { body = await resp.json(); } catch { /* handled below */ }
    if (!resp.ok || !body?.txTime || !body?.txSecret) {
        // Keep the existing authenticated route retry for a stream that isn't ready yet.
        if (decision && resp.status === 503 && body?.code === 'no_edge_available') {
            return mintViewerToken(ppcenter, appId, streamName, { force, signal });
        }
        throw new Error(body?.message || `token request failed (status ${resp.status})`);
    }

    if (body.decision !== undefined) validatePlayDecision(body.decision);
    const expiresAt = body.expiresAt || '';
    if (cacheEnabled) {
        let expiresAtMs = Date.parse(expiresAt);
        if (!Number.isFinite(expiresAtMs)) expiresAtMs = Date.now() + 5 * 60 * 1000;
        if (expiresAtMs > Date.now() + TOKEN_CACHE_MARGIN_MS) {
            viewerTokenCache.set(key, {
                txTime: body.txTime,
                txSecret: body.txSecret,
                expiresAt,
                expiresAtMs,
            });
        }
    }
    return { txTime: body.txTime, txSecret: body.txSecret, expiresAt, cached: false, decision: body.decision };
}

function newClientId() {
    return globalThis.crypto?.randomUUID ? crypto.randomUUID() : `pplayer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// Live-edge catch-up is switched OFF for now (CATCHUP_ENABLED below): it has
// no working actuator - playbackRate is ignored for a MediaStream-backed
// element, and lowering the jitter-buffer target can only drain a few tens of
// ms and is a no-op once the buffer already sits at its minimum. Flip the
// flag to bring the buffer-based version back.
//
// Live-edge catch-up (see catchup-controller.mjs): drains delay that has
// already built up, rather than just limiting how fast new delay accrues.
// "catchupTargetMs" lets a deployment tune this the same way "bufferMs"
// tunes the playout buffer.
//
// It only has anything to actuate when a playout buffer was explicitly pinned:
// draining then means temporarily lowering that pinned target so the jitter
// buffer plays out ahead. With the default (no bufferMs), the browser's own
// adaptive jitter buffer already shrinks back down on its own, so the
// controller is deliberately left without an actuator and reports itself
// unavailable instead of pretending. The previous playbackRate actuator never
// worked at all - the rate is ignored for a MediaStream-backed element.
const catchupTargetMs = (() => {
    const raw = new URLSearchParams(window.location.search).get('catchupTargetMs');
    const parsed = raw !== null ? Number(raw) : NaN;
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_TARGET_MS;
})();

// How far below the pinned buffer to drop while catching up. Small enough that
// draining stays gradual rather than forcing an audible skip, and clamped by
// applyPlayoutBuffer to MIN_BUFFER_MS anyway.
const CATCHUP_BUFFER_DRAIN_MS = 50;

function applyCatchUpBuffer(engaged) {
    // No pinned buffer means the browser's adaptive one is in charge and
    // already drains excess delay - there is nothing here to lower. Returning
    // false keeps the controller (and the on-screen label) honest about that.
    if (bufferMs === null) return false;
    const pc = activePlaybackPath?.pc || reader?.pc;
    if (!pc) return false;
    return applyPlayoutBuffer(pc, engaged ? bufferMs - CATCHUP_BUFFER_DRAIN_MS : bufferMs) !== null;
}

const CATCHUP_ENABLED = false;

const catchUpController = new CatchUpController(video, {
    targetMs: catchupTargetMs,
    onCatchUp: applyCatchUpBuffer,
});
catchUpController.setEnabled(CATCHUP_ENABLED);

// Auto-recovers the "receiving bytes but decoding nothing" stall (see
// stall-watchdog.mjs) by doing exactly what a manual Start click does -
// tear down and renegotiate the whole session. Observed cause: an OBS
// stop/restart during which Origin's forward-to-Edge WHIP session survives
// in a stuck state (see the 2026-09-16 incident notes), which no amount of
// front-end buffering/catch-up tuning fixes since no decodable frame is
// ever arriving in the first place.
let mediaRttHighStreak = 0;
// If auto audio-only itself receives no audio, the session really is stuck
// (the old StallWatchdog restart scenario); restart instead of leaving a
// silent snapshot on screen forever.
let audioOnlyZeroKbpsTicks = 0;

const stallWatchdog = new StallWatchdog({
    onStall: () => {
        if (autoAbrHandlesStalls()) {
            stallWatchdog.reset();
            return;
        }
        console.warn('[Watchdog] Video stalled (receiving data, 0 fps) - restarting stream');
        showToast('Stream stalled, reconnecting...');
        startStream(lastStartManual);
    }
});

// Rebuffering accounting for the pull stats. A pause longer than the
// threshold counts as one lag event; the totals ride along on the viewer
// session (start/heartbeat/stop) so ppcenter can derive a rebuffering rate.
const lagTracker = new LagTracker();
const HEAVY_LAG_MS = 5000;
let heavyLagTimer = null;
let videoFreezeSince = null;
let lastVideoPlaybackPeer = null;
let heavyLagAudio = null;
let fallbackHeavyLagP2P = null;

// Playout buffer length: how much media the jitter buffer holds before
// rendering, trading latency against resilience to jitter. Purely local -
// nothing is negotiated with the server, and there is no UI control for it.
// Defaults to 200 ms; a "bufferMs" query parameter can still
// override it for testing.
let bufferMs = parseBufferMs(new URLSearchParams(window.location.search).get('bufferMs')) ?? DEFAULT_BUFFER_MS;

// Normally P2P is opt-out for signed links: checked, playback asks ppcenter
// for a direct connection and races it against the edge leg, falling back to
// the edge node when NAT traversal fails or the decision is edge-only.
// Unchecked forces edge-only. ?p2p=0 / ?p2p=false unchecks it (edge-only share
// link); on a page with no ppcenter params the checkbox has no effect.
//
// P2P connection is temporarily disabled in pplayer while the standalone
// p2player harness (D:\gitlab\ppcdn\p2player) brings up and verifies P2P
// playback. All P2P code below and in playback-paths.mjs /
// playback-race-controller.mjs / nat-probe.mjs is retained; flip this to true
// to re-enable once P2P playback is proven end-to-end.
const P2P_CONNECTION_ENABLED = true;

const p2pCheckbox = document.getElementById('p2pCheckbox');
(() => {
    if (p2pCheckbox && !P2P_CONNECTION_ENABLED) {
        p2pCheckbox.checked = false;
        p2pCheckbox.disabled = true;
        p2pCheckbox.title = 'P2P is temporarily disabled (testing in p2player).';
    }
    const raw = new URLSearchParams(window.location.search).get('p2p');
    if (p2pCheckbox && raw !== null) {
        p2pCheckbox.checked = !(raw === '0' || raw === 'false');
    }
})();

function preferP2P() {
    return P2P_CONNECTION_ENABLED && (p2pCheckbox ? p2pCheckbox.checked : true);
}

// Toggling the switch mid-session re-requests the play decision so the change
// takes effect right away, instead of only on the next Start. Idle toggles do
// nothing (the decision is only asked for when a start begins).
if (p2pCheckbox) {
    p2pCheckbox.addEventListener('change', () => {
        if (reader || playbackRace) {
            startStream(lastStartManual);
        }
    });
}

// HEVC/H264 multitrack simulcast (see
// docs/design/whip-hevc-h264-multitrack-simulcast-design.zh-CN.md §4.4):
// pplayer picks a codecType before the WHEP handshake ever starts, since
// H264 and HEVC live on two entirely independent WHIP/WHEP sessions
// server-side - there's no way to switch codec mid-session the way ABR
// switches simulcast layers.
//
// codecType is a URL *path segment* (".../h264/whep" or ".../hevc/whep"),
// inserted right before the trailing "whep" - see the design doc's §3.1.
// A URL with no codecType segment (the pre-multitrack shape) is left
// untouched: ppcenter/ppmmx both interpret that as "h264" (§6.2 default),
// so there is nothing to add when H264 is what got selected anyway.
function insertCodecTypeSegment(whepUrl, codecType) {
    if (codecType !== 'h264' && codecType !== 'hevc') return whepUrl;
    const u = new URL(whepUrl);
    const parts = u.pathname.split('/');
    const whepIndex = parts.lastIndexOf('whep');
    if (whepIndex <= 0) return whepUrl; // not a recognizable WHEP URL - leave it alone
    // Idempotent: replaces an existing codecType segment (h264<->hevc
    // fallback re-navigation) rather than accumulating one on retry.
    if (whepIndex >= 2 && (parts[whepIndex - 1] === 'h264' || parts[whepIndex - 1] === 'hevc')) {
        parts[whepIndex - 1] = codecType;
    } else {
        parts.splice(whepIndex, 0, codecType);
    }
    u.pathname = parts.join('/');
    return u.toString();
}

// The inverse of insertCodecTypeSegment - strips a codecType segment back
// out, used only for the one-shot HEVC->H264 fallback (see
// negotiateAndConnect) so the retry doesn't keep stacking segments.
function stripCodecTypeSegment(whepUrl) {
    try {
        const u = new URL(whepUrl);
        const parts = u.pathname.split('/');
        const whepIndex = parts.lastIndexOf('whep');
        if (whepIndex >= 2 && (parts[whepIndex - 1] === 'h264' || parts[whepIndex - 1] === 'hevc')) {
            parts.splice(whepIndex - 1, 1);
            u.pathname = parts.join('/');
            return u.toString();
        }
    } catch (e) { /* not a valid absolute URL - fall through */ }
    return whepUrl;
}

// True only for a WHEP URL this page assembled itself from ppcenter's bare edge
// stream base (startDirectStream). A caller-supplied full URL (?url=) is signed
// over its exact codec path and must never be rewritten.
let codecPathFallback = false;

// Next WHEP URL to try after `whepUrl` returned 404, or null when exhausted:
// hevc -> h264 -> bare (no codec segment, where a multitrack-off publisher lives).
// The edge verifies the signature with the codec segment stripped, so all three
// share one query string. A typed ".../hevc" is an explicit request and never
// silently downgraded to H264.
function nextCodecPathCandidate(whepUrl) {
    const u = new URL(whepUrl);
    const parts = u.pathname.split('/');
    const whepIndex = parts.lastIndexOf('whep');
    const codec = whepIndex >= 2 ? parts[whepIndex - 1] : '';
    if (codec === 'hevc' && !(manualStream && manualStream.codec === 'hevc')) {
        parts[whepIndex - 1] = 'h264';
        u.pathname = parts.join('/');
        return { url: u.toString(), codecType: 'h264' };
    }
    if (codec === 'h264') {
        parts.splice(whepIndex - 1, 1);
        u.pathname = parts.join('/');
        return { url: u.toString(), codecType: 'h264' };
    }
    return null;
}

let reader = null;
let readerGeneration = 0;
// Guards the one-shot "edge rejected the WHEP token, refresh the play
// decision" recovery (see handleEdgeAuthRejected), so a persistent 401 can't
// loop. Reset for each new playback generation in startStream.
let edgeAuthRefreshed = false;
// The RTCRtpReceiver the Edge SEI reader is currently attached to, not a
// boolean. MediaMTXWebRTCReader reconnects a failed WHEP session internally
// (new PeerConnection, new receiver) without going through startStream, so a
// plain "already attached" flag would stay true across that retry and the new
// receiver - whose PeerConnection also sets encodedInsertableStreams - would
// never get a consumer. Every encoded frame would then be held at the transform
// insertion point forever (received/assembled, framesDecoded 0, black/2x2
// video) exactly when a first WHEP attempt fails and the retry succeeds.
let seiReaderReceiver = null;
let p2pSeiReaderAttached = false;
// Fast, SEI-specific stall detector for the exact symptom in startP2PPlayback's
// p2pSeiEnabled comment: encodedInsertableStreams can hold every encoded frame
// at the transform forever (received/assembled, framesDecoded stuck at 0)
// instead of a parse error or a clean failure. The generic StallWatchdog can't
// catch this - it only arms after firstFrameDecoded (see updateStats), which
// never becomes true here. p2pSeiZeroDecodeStreak counts consecutive
// updateStats() ticks (1/sec) where packets are arriving but framesDecoded is
// still 0; p2pSeiWatchdogTrip is the current P2P attempt's fallbackToEdge,
// reachable from updateStats() (a module-level function, not a closure over
// startP2PPlayback) only via this reference. One-shot: cleared the moment it
// fires, so a session that reaches this never retries SEI again (the P2P leg
// itself is untouched - this only abandons the transform in favor of edge,
// via the same fallback every other P2P failure already uses).
let p2pSeiZeroDecodeStreak = 0;
let p2pSeiWatchdogTrip = null;
const P2P_SEI_STALL_SECONDS = 3;
let controlClient = null;
let statsInterval = null;
// Set once a playback path is actually carrying media. In direct mode this
// is the reader; in raced mode it's whichever leg won. All three expose
// .pc, so one accessor covers every mode.
let activePlaybackPath = null;
let activePlaybackPathName = 'edge'; // 'edge' | 'p2p', for latency reporting
// Name of the edge node currently serving this pull; empty for P2P.
let activeEdgeNodeName = '';
let playbackRace = null;
let edgeTransportRace = null;
let playRequestAbortController = null;
let lastStats = { videoBytes: 0, audioBytes: 0, timestamp: 0 };
const nominalFpsByPeer = new WeakMap();
const configuredNominalFps = validNominalFps(new URLSearchParams(window.location.search).get('nominalFps'));

function validNominalFps(value) {
    const fps = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
    return fps > 0 && fps <= 240 ? fps : null;
}

function nominalVideoRate(pc, trackId) {
    const metadataFps = validNominalFps(abrEngine.trackRegistry[trackId]?.nominal_fps);
    if (metadataFps !== null) return { fps: metadataFps, origin: 'track_metadata' };
    const parsed = nominalFpsByPeer.get(pc);
    if (parsed?.trackId === trackId && parsed.fps !== null) return { fps: parsed.fps, origin: 'h264_sps' };
    return { fps: configuredNominalFps, origin: configuredNominalFps === null ? 'unknown' : 'configured' };
}
// framesPerSecond is a browser snapshot and can swing sharply at a stats
// boundary. Average the decoded-frame counter over real elapsed time instead.
function createDecodedFpsAverager() {
    const samples = [];
    let seconds = 0;
    let frames = 0;
    return {
        reset() {
            samples.length = 0;
            seconds = 0;
            frames = 0;
        },
        get sampleSeconds() { return seconds; },
        add(fps, sampleSeconds) {
            if (!Number.isFinite(fps) || fps < 0 ||
                !Number.isFinite(sampleSeconds) || sampleSeconds <= 0) {
                this.reset();
                return null;
            }
            const sample = { seconds: sampleSeconds, frames: fps * sampleSeconds };
            samples.push(sample);
            seconds += sample.seconds;
            frames += sample.frames;
            while (seconds > 5 && samples.length > 1) {
                const oldest = samples[0];
                const removeSeconds = Math.min(seconds - 5, oldest.seconds);
                const removeFrames = oldest.frames * removeSeconds / oldest.seconds;
                oldest.seconds -= removeSeconds;
                oldest.frames -= removeFrames;
                seconds -= removeSeconds;
                frames -= removeFrames;
                if (oldest.seconds <= 1e-9) samples.shift();
            }
            return seconds >= 3 ? frames / seconds : null;
        },
    };
}
const decodedFpsAverager = createDecodedFpsAverager();
// Client low-FPS reporting: layer selection is server-side, but the browser is
// the only side that sees decoded frames, so it accumulates "decoded FPS
// stayed below the threshold" and reports a single rising edge through
// LATENCY_REPORT.fps_low. The server ABR then decides whether to downgrade.
// sourceFps >= threshold is required so a low-framerate source (e.g. 15fps)
// that decodes at its own rate is never mistaken for a decode shortfall.
const FPS_LOW_THRESHOLD = 24;
const FPS_LOW_CONFIRMATIONS = 3;
const FPS_LOW_RECOVER_CONFIRMATIONS = 3;
const FPS_LOW_MIN_AFTER_FIRST_FRAME_MS = 5000;
let lowFpsSamples = 0;
let lowFpsRecoverSamples = 0;
let fpsLowLatched = false;
let fpsLowReportPending = false;
let initialHeightApplied = false;
let sdkLastPlayOptions = null;
let pendingQualityTarget = null;
// Tencent parity: 1440p/1080p/720p connect over TCP, 360p and audio-only over
// UDP. Auto mode keeps the SDK's UDP/TCP startup race because the layer is only
// known after the WHEP session exists. Resolved once per play() so reconnects
// reuse the same transport.
const ICE_TCP_MIN_HEIGHT = 720;
// Last decoded MediaStream of the active path. Kept separately from
// video.srcObject because a parked session pauses the element but must keep
// the receiver/decoder warm for the next play.
let currentMediaStream = null;
// A parked playback session: the WHEP peer connection, control WebSocket and
// the browser's receiver stay alive after exit, so the next play() with the
// same stream/p2p/codec can reattach without paying ICE/DTLS again. This is
// what makes repeated start/stop on an IPv4-only client fast - a fresh WHEP
// session's ICE is still the cold-start floor.
let warmSession = null;
let streamParked = false;
const WARM_SESSION_TTL_MS = 30000;

// Loss has to be read as a RATE, not as a packet count. Audio runs at ~50
// packets/s and video at several hundred, so the two cumulative counters the
// stats panel used to print are an order of magnitude apart before a single
// packet is lost - which is how "audio loses far more than video" got read off
// a panel that was really showing "audio and video have different packet
// rates". These accumulate the per-tick deltas over the session for the
// per-kind loss RATE reported to ppcenter on LATENCY_REPORT (audio_loss_pct/
// video_loss_pct). The panel itself no longer prints either the raw counts or
// the rate: neither survives being read as "audio is worse", so the row is
// deliberately gone from the Video/Audio groups.
let lossTotals = { videoLost: 0, videoRecv: 0, audioLost: 0, audioRecv: 0 };

function resetLossTotals() {
    lossTotals = { videoLost: 0, videoRecv: 0, audioLost: 0, audioRecv: 0 };
}

// null when nothing has been expected yet (no packet of that kind has arrived),
// which the caller must show as "no reading" rather than as 0%.
function lossRatePct(lost, received) {
    const expected = lost + received;
    if (expected <= 0) return null;
    return (lost / expected) * 100;
}
let previousTrackType = null; // Track if we were in audio-only mode
let firstFrameDecoded = false; // Set when fps>0 is first seen; only then does the stall watchdog start monitoring
let lastVideoTrackId = null;
// Snapshot overlay shown while playing the audio-only track, so the paused
// video area keeps the last rendered frame instead of going black.
let audioOnlyCover = null;
// Set when SELECT_LAYER is issued; the next video resize reports how long the
// actual media switch took, which is the part users perceive as "slow".
let lastLayerSwitchAt = 0;
// A server LAYER_SWITCHED ack is not the same as the new layer actually being
// on screen. Until the target dimensions render (or this timeout), ABR and
// StallWatchdog must treat the switch as in progress - not as a decode stall -
// or a slow-but-successful switch cascades into another switch/audio-only.
let pendingLayerRender = null; // { width, height, since }
const LAYER_RENDER_TIMEOUT_MS = 30000;
// Which codec path (see insertCodecTypeSegment above) the active session is
// using - drives the status display and tells attachSeiTimestampReader
// which NAL framing to parse (see sei-timestamp.js).
let activePlaybackCodec = 'h264';
// HEVC/H264 multitrack §4.4 "playback failure downgrade": a HEVC session that fails to
// negotiate falls back to H264 exactly once per startStream() call, so a
// server that's misconfigured for both codecs can't cause an infinite
// reconnect loop bouncing between them.
let hevcFallbackUsed = false;

// Codec names taken straight off the negotiated transceivers. getStats() only
// emits a "codec" report for a track once media has actually been received on
// it, and mmx pauses the audio track server-side whenever the ABR engine drops
// to a video-only layer (SET_MEDIA_STATE), so audio can sit with no codec
// report for long stretches - which is what left the Audio panel stuck on
// "N/A". The negotiated parameters are known from the moment the answer is
// applied and don't depend on packets flowing, so they're the reliable source;
// the live stats are still preferred when present, since they name the codec
// actually in use rather than merely negotiated.
let negotiatedCodecs = { audio: null, video: null };

// Reads the codec each receiver negotiated, e.g. "audio/opus" -> "opus".
function readNegotiatedCodecs(pc) {
    const out = { audio: null, video: null };
    if (!pc || typeof pc.getReceivers !== 'function') return out;
    for (const r of pc.getReceivers()) {
        const kind = r.track && r.track.kind;
        if (kind !== 'audio' && kind !== 'video') continue;
        // getParameters() on a receiver isn't available in every browser.
        let codecs = null;
        try {
            codecs = r.getParameters && r.getParameters().codecs;
        } catch (e) { /* not supported here */ }
        if (!codecs || !codecs.length) continue;
        // Skip the auxiliary payload types (retransmission, forward error
        // correction, DTMF); they're negotiated alongside the real codec but
        // aren't what's carrying the media.
        const main = codecs.find(c => {
            const sub = String(c.mimeType || '').split('/')[1] || '';
            return !/^(rtx|red|ulpfec|flexfec|CN|telephone-event)$/i.test(sub);
        }) || codecs[0];
        const sub = String(main.mimeType || '').split('/')[1];
        if (sub) out[kind] = sub;
    }
    return out;
}

// p2p delay: local render time minus the timestamp the OBS publisher
// embedded when it sent the frame (see docs/obs-abs-timestamp-protocol.md
// in the OBS repo). Two independent sources feed the same displayed value:
//
// 1. SEI (sei-timestamp.js): read directly out of the encoded H.264
//    bitstream via WebCodecs Insertable Streams. Survives mmx-to-mmx
//    cascading (no server-side relay needed) and is inherently correct
//    for whatever layer is actually being decoded. Chromium-only.
// 2. Server relay (OBS_TIMESTAMP over the ABR control WebSocket, see
//    obs_timestamp_broadcast.go in mmx): mmx extracts the same in-band SEI
//    from the publisher's bitstream - RTMP/SRT/WHIP ingest alike - and
//    rebroadcasts it, so this only needs a direct OBS->mmx->player hop
//    (no cascading). Kept as a fallback for non-Chromium browsers where
//    SEI reading isn't available.
//
// SEI takes priority whenever both are reporting fresh values.
let lastP2PDelayMs = null;
let lastP2PDelayAt = 0;
let lastP2PDelaySource = null; // 'sei' | 'relay'
const P2P_DELAY_STALE_MS = 5000;

// Public page API: the last per-frame publisher timestamp seen on either the
// in-band SEI path or the OBS_TIMESTAMP relay. This is the UTC ms stamped by
// ppobs when the frame was encoded, not the local time at which the browser
// paints it; callers that need paint time should combine it with
// requestVideoFrameCallback. Null once the stream has been silent for
// P2P_DELAY_STALE_MS so a paused/reconnected player never reports a stale frame.
let lastFrameTimestampInfo = null;

function getCurrentFrameTimestamp() {
    if (!lastFrameTimestampInfo) return null;
    const ageMs = Date.now() - lastFrameTimestampInfo.receivedAtMs;
    if (ageMs < 0 || ageMs > P2P_DELAY_STALE_MS) return null;
    return { ...lastFrameTimestampInfo, ageMs };
}

function noteFrameTimestamp(timestampMs, source) {
    const value = Number(timestampMs);
    if (!Number.isFinite(value) || value <= 0) return null;
    const info = {
        timestampMs: value,
        source,
        path: activePlaybackPathName,
        receivedAtMs: Date.now(),
    };
    lastFrameTimestampInfo = info;
    const callback = typeof window !== 'undefined' && window.pplayer
        ? window.pplayer.onFrameTimestamp
        : null;
    if (typeof callback === 'function') {
        try {
            callback({ ...info, ageMs: 0 });
        } catch (e) {
            console.warn('[pplayer] onFrameTimestamp callback failed:', e);
        }
    }
    return info;
}

if (typeof window !== 'undefined') {
    window.pplayer = Object.assign(window.pplayer || {}, {
        getCurrentFrameTimestamp,
    });
}
// Fixed compensation added to every delay reading, on BOTH the P2P and the
// Edge path (they share reportP2PDelay below, so there is no per-path
// branch). The in-band OBS SEI timestamp is stamped after encoding and read
// when the encoded frame reaches the receiver, so the raw subtraction stops
// short of the true end-to-end delay: it misses the encode time already spent
// before the stamp, and the decoder + compositor/render time after reception.
// +50ms stands in for that overhead. The configured playout buffer is added
// separately in reportP2PDelay: the SEI is read before the receiver's jitter
// buffer releases the frame, so without it the number would omit the largest
// local contribution on an edge pull. One shared computation keeps the two
// paths directly comparable.
const P2P_DELAY_FIXED_COMPENSATION_MS = 50;
// Both ends of the subtraction must share a clock base: the timestamp comes
// from ppobs's NTP-disciplined clock, so the local side has to be corrected
// by the ppcenter offset (see time-sync.js) before subtracting. Until that
// first calibration lands we don't compute a delay at all rather than
// publishing a number built on an unknown clock skew.
let timeSync = null;
// Even with calibration, a badly wrong clock (or a stale offset after
// ppcenter has been unreachable for a while) can still produce impossible
// values. A negative reading is always a clock artifact (media cannot arrive
// before it was sent), and anything near 60s is not a delay either since no
// WebRTC jitter buffer holds minutes of media. Only values outside this band
// fall back to the RTT/jitter-buffer estimate. The floor is deliberately 0,
// not ~100ms: a direct P2P hop (same LAN/datacenter, small jitter buffer) can
// legitimately measure well under 100ms, and the old ~100ms floor silently
// discarded those real readings and replaced them with an estimate. The upper
// bound matters: without it, positive skew (e.g. the ~145s seen when ppobs
// anchored its timestamps to a drifting monotonic clock) got printed verbatim
// while negative skew was correctly caught.
const P2P_DELAY_MIN_PLAUSIBLE_MS = 0;
const P2P_DELAY_MAX_PLAUSIBLE_MS = 60000;

function reportP2PDelay(timestampMs, source) {
    // SEI is strictly more accurate (in-band, cascade-safe, no rid
    // ambiguity) - once it's reporting, ignore stale server-relay values.
    if (source === 'relay' && lastP2PDelaySource === 'sei' &&
        (Date.now() - lastP2PDelayAt) < P2P_DELAY_STALE_MS) {
        return;
    }
    // Expose the raw timestamp even before TimeSync has calibrated: reading
    // it does not require a local clock, only computing the delay does.
    if (noteFrameTimestamp(timestampMs, source) === null) return;
    // No calibrated clock yet => no delay. Deliberately not falling back to
    // a raw Date.now(): that's what produced the bogus readings this whole
    // mechanism exists to fix.
    const correctedNow = timeSync ? timeSync.now() : null;
    if (correctedNow === null) return;

    // The SEI is read from the encoded frame as it arrives, before the
    // receiver's playout buffer releases it and before decode/render. Add the
    // configured buffer so the reported delay reflects what the viewer
    // experiences rather than transport-only time.
    const playoutBufferMs = Number.isFinite(bufferMs) ? bufferMs : 0;
    lastP2PDelayMs = correctedNow - Number(timestampMs) + P2P_DELAY_FIXED_COMPENSATION_MS + playoutBufferMs;
    lastP2PDelayAt = Date.now();
    lastP2PDelaySource = source;

    // Only report plausible values upstream; see the bounds above. The path
    // dimension lets ppcenter compare Edge against P2P (PLY-011).
    if (timeSync && lastP2PDelayMs >= P2P_DELAY_MIN_PLAUSIBLE_MS &&
        lastP2PDelayMs <= P2P_DELAY_MAX_PLAUSIBLE_MS) {
        timeSync.reportLatency({ path: activePlaybackPathName, delayMs: lastP2PDelayMs });
    }
}

// freshPlausibleP2PDelayMs returns the last SEI/relay measurement only while
// it is fresh and inside the same plausibility band used by the UI. Heartbeat
// reports must use this gate too: reportP2PDelay intentionally keeps an
// implausible value around for the UI's "estimate instead" fallback, but
// sending that value upstream poisons the per-stream/server aggregate after
// reconnect/clock-skew events (e.g. the observed 65510 ms sample).
function freshPlausibleP2PDelayMs() {
    if (!Number.isFinite(lastP2PDelayMs)) return null;
    if ((Date.now() - lastP2PDelayAt) >= P2P_DELAY_STALE_MS) return null;
    if (lastP2PDelayMs < P2P_DELAY_MIN_PLAUSIBLE_MS ||
        lastP2PDelayMs > P2P_DELAY_MAX_PLAUSIBLE_MS) return null;
    return lastP2PDelayMs;
}

// One-shot report of which path actually played, so ppcenter can count the
// true P2P penetration rate (P2P plays / total plays). Fired once per play:
// 'edge' immediately for an edge-only decision, or - for a p2p-connect
// decision - only once the controller settles ('p2p' if it committed to P2P,
// 'edge' if it gave up or reverted), because a p2p-connect offer does NOT mean
// P2P carried the media (a symmetric-NAT viewer falls back to edge). Reset per
// play in startFromPpcenter. Best-effort and keepalive so a tab closing right
// after it settles still delivers the beacon.
let playOutcomeReported = false;
// Set from the play decision so the outcome row carries the network condition
// (eligibility verdict + observed NAT types), not just the settled path.
let playOutcomeCondition = null;
// Pull-stream reporting state: playStartedAt is set when the play request goes
// out, firstFrameAt when the first video frame is decoded, so costTime is the
// ms from requesting the connection to receiving video data.
let playStartedAt = null;
let firstFrameAt = null;
// One requestVideoFrameCallback registration per play. The edge path used to
// learn about the first frame only from updateStats' 1Hz fps sample, which could
// report a load time up to ~1s later than the actual first presented frame.
let firstFrameCallbackArmed = false;
let firstFrameCallbackId = null;
// The edge path holds the media stream back until the connect-time RTT check
// has decided whether this WHEP session stays on UDP or is re-negotiated over
// TCP. Without this, a degraded UDP session shows a frame (and then restarts)
// before the TCP verdict, which looks like playback opening twice.
let edgeMediaAttachAllowed = false;
let pendingEdgeMediaStream = null;
let activePlayConfig = null;
let playReportIpv4 = '';

function currentQualityLevel() {
    const h = (typeof video !== 'undefined' && video && video.videoHeight) || 0;
    return h > 0 ? `${h}p` : '';
}

// One connection report per play attempt (success or failure), sent to
// POST /v1/play/outcome. connType is p2p|edge, costTime is ms to first video,
// isOK says whether it connected, and reason carries the failure reason when
// isOK is false (or the eligibility verdict on success).
function reportPlayOutcome(playConfig, path, { isOK = true, reason = '' } = {}) {
    if (playOutcomeReported || !playConfig) return;
    playOutcomeReported = true;
    const headers = { 'Content-Type': 'application/json' };
    if (playConfig.txTime && playConfig.txSecret && playConfig.appId) {
        headers['Authorization'] = `Bearer ${playConfig.appId}:${playConfig.txTime}:${playConfig.txSecret}`;
    }
    const costTime = (isOK && firstFrameAt && playStartedAt) ? Math.max(0, firstFrameAt - playStartedAt) : 0;
    const body = {
        appId: playConfig.appId,
        streamName: playConfig.streamName,
        connType: path,
        path, // legacy name for the same value
        isOK,
        costTime,
        ipv4: playReportIpv4 || undefined,
        qualityLevel: isOK ? currentQualityLevel() : '',
        reason: (isOK ? playOutcomeCondition?.reason : reason) || undefined,
        publisherNat: playOutcomeCondition?.publisherNat,
        playerNat: playOutcomeCondition?.playerNat,
    };
    try {
        fetch(new URL('/v1/play/outcome', playConfig.ppcenter).toString(), {
            method: 'POST',
            headers,
            keepalive: true,
            body: JSON.stringify(body),
        }).catch(() => {});
    } catch {
        // Malformed ppcenter URL etc. - reporting is best-effort.
    }
    // A successful outcome means playback started: open the viewer session so
    // the console can list it as online (see startPlaySession). Pass the same
    // video-load time the outcome reports.
    if (isOK) {
        startPlaySession(playConfig, path, costTime);
    }
}

function reportFirstPresentedFrame(path) {
    const session = telemetrySession;
    if (!session || session.firstFrame) return;
    session.firstFrame = true;
    emitTelemetry('first_frame', { path, costTimeMs: Math.max(0, Date.now() - session.startedAt) });
}

// Marks firstFrameAt at the first frame the browser actually presents, instead
// of waiting for updateStats' 1Hz fps sample (which could overstate the load
// time by up to a second). Used by the edge path; the P2P path already does
// this from its own onNegotiated callback. Safe to call for every video track:
// only the first call arms a callback, and reportPlayOutcome is once-guarded.
function armFirstVideoFrameCallback(generation) {
    if (firstFrameCallbackArmed) return;
    if (typeof video.requestVideoFrameCallback !== 'function') return;
    firstFrameCallbackArmed = true;
    const trace = startupTrace;
    const source = video.srcObject;
    const callbackId = video.requestVideoFrameCallback((now, metadata = {}) => {
        if (firstFrameCallbackId !== callbackId) return;
        firstFrameCallbackId = null;
        if (generation !== readerGeneration || video.srcObject !== source) return;
        edgeTransportRace?.finish();
        lastVideoPlaybackPeer = playbackPeer();
        recordStartupPresentation(now, metadata, trace);
        const decode = Number.isFinite(metadata.processingDuration)
            ? ` decoder-processing=${(metadata.processingDuration * 1000).toFixed(1)}ms` : '';
        startupMark('first-frame', 'source=video-frame-callback' + decode, trace, 'media-attached');
        if (firstFrameAt === null) {
            firstFrameAt = Date.now();
            reportPlayOutcome(activePlayConfig, activePlaybackPathName || 'edge');
        }
        reportFirstPresentedFrame(activePlaybackPathName || 'edge');
    });
    firstFrameCallbackId = callbackId;
}

// The startup ICE check finishes before the edge session is shown.
function attachEdgeMedia(stream, generation) {
    if (generation !== readerGeneration || !stream) return;
    pendingEdgeMediaStream = null;
    attachPlaybackMedia(stream);
    startupMark('media-attached', '', startupTrace, 'pc-connected');
    startStartupMediaStats(playbackPeer());
    armFirstVideoFrameCallback(generation);
}

function attachPlaybackMedia(stream) {
    currentMediaStream = stream;
    if (heavyLagAudio) {
        const audio = stream.getAudioTracks();
        const attached = video.srcObject?.getAudioTracks() || [];
        if (video.srcObject && video.srcObject.getVideoTracks().length === 0 &&
            audio.length === attached.length && audio.every(track => attached.includes(track))) return;
        video.srcObject = new MediaStream(audio);
        video.play().catch(() => {});
    } else if (video.srcObject !== stream) {
        video.srcObject = stream;
    }
    window.WebRtcPresentation?.attach(video, {
        onCanvasUnavailable: onCanvasFallbackUnavailable,
    });
}

function playbackPeer() {
    return activePlaybackPath?.pc || reader?.pc;
}

function clearHeavyLagTimer() {
    clearTimeout(heavyLagTimer);
    heavyLagTimer = null;
}

function syncHeavyLagAudio() {
    const state = heavyLagAudio;
    const pc = playbackPeer();
    if (!state || pc?.connectionState !== 'connected' ||
        controlClient?.ws?.readyState !== WebSocket.OPEN) return;
    if (reader && activePlaybackPath === reader && reader.sessionId !== controlClient.sessionId) return;

    const useLowest = state.useLowest || pc !== state.pc;
    const lowest = useLowest ? abrEngine.videoTrackIds[0] : undefined;
    if (useLowest && lowest === undefined && abrEngine.audioTrackId === null) return;
    if (state.socket !== controlClient.ws) {
        state.socket = controlClient.ws;
        state.lowest = undefined;
        state.pauseSent = false;
    }
    if (lowest !== undefined && state.lowest !== lowest) {
        if ((videoPaused ? lastVideoTrackId : abrEngine.currentTrackId) !== lowest) {
            controlClient.selectLayer(lowest, ABR_REASON_AUTO_BANDWIDTH);
        }
        state.lowest = lowest;
    }
    if (!state.pauseSent) {
        state.pauseSent = controlClient.setMediaState({ video: 'paused', audio: audioPaused ? 'paused' : 'resumed' });
    }
    if (abrEngine.audioTrackId !== null) {
        abrEngine.audioOnlyAuto = abrEngine.isAutoMode;
        abrEngine.notifyLayerSwitched(abrEngine.audioTrackId);
        previousTrackType = 'audio';
    }
}

function enterHeavyLagAudio(lagDuration) {
    if (heavyLagAudio || videoPaused || document.hidden || streamParked ||
        (activePlaybackPathName === 'edge' && !abrEngine.isAutoMode) ||
        !video.srcObject || (!firstFrameDecoded && firstFrameAt === null)) return;
    const pc = playbackPeer();
    const sourcePeer = lastVideoPlaybackPeer || pc;
    heavyLagAudio = { pc: sourcePeer, useLowest: pc?.connectionState !== 'connected' || pc !== sourcePeer };
    clearHeavyLagTimer();
    try {
        window.pplayer?.onHeavyLag?.(reader?.conf.url, Math.round(lagDuration));
    } catch (error) {
        console.warn('[pplayer] onHeavyLag callback failed:', error);
    }
    captureAudioOnlyCover();
    videoPaused = true;
    audioPaused = false;
    if (abrEngine.videoTrackIds.includes(abrEngine.currentTrackId)) lastVideoTrackId = abrEngine.currentTrackId;
    pendingLayerRender = null;
    restoreLayerRenderBuffer();
    catchUpController.reset();
    stallWatchdog.reset();
    attachPlaybackMedia(video.srcObject);
    syncHeavyLagAudio();
    if (heavyLagAudio.useLowest && activePlaybackPathName === 'p2p') fallbackHeavyLagP2P?.();
    emitTelemetry('audio_only', { reason: 'heavy_lag', from: lastVideoTrackId });
    showToast('Weak network, switching to audio...');
}

function autoAbrHandlesStalls() {
    return activePlaybackPathName === 'edge' && abrEngine.isAutoMode &&
        abrEngine.videoTrackIds.length > 0 && controlClient?.ws?.readyState === WebSocket.OPEN;
}

function checkVideoFreeze(stalled, abrManaged = false) {
    if (videoPaused || video.paused || document.hidden || streamParked ||
        (!firstFrameDecoded && firstFrameAt === null) || !video.srcObject) {
        videoFreezeSince = null;
        return;
    }
    if (!stalled) {
        if (videoFreezeSince !== null && lagTracker.stalledSince === null) endPlaybackStall();
        videoFreezeSince = null;
        return;
    }
    const now = Date.now();
    videoFreezeSince ??= now;
    const lagDuration = now - videoFreezeSince;
    if (lagDuration > HEAVY_LAG_MS && !abrManaged) {
        enterHeavyLagAudio(endPlaybackStall(now));
    }
}

function leaveHeavyLagAudio() {
    if (!heavyLagAudio) return;
    heavyLagAudio = null;
    videoFreezeSince = null;
    if (currentMediaStream) {
        attachPlaybackMedia(currentMediaStream);
        video.play().catch(() => {});
    }
    hideAudioOnlyCover();
}

// ── Viewer session tracking (console "online pull" list) ──────────────────
// A session opens once playback actually starts (same moment the success
// outcome is reported), is kept alive by a ~20s heartbeat, and closes on
// teardown or page unload. ppcenter lists sessions whose last heartbeat is
// still fresh, so a viewer that vanishes without a stop report ages out.
let playSessionId = null;
let playSessionHeartbeatTimer = null;
// When the current session opened (ms). P2P delay is only reported once
// playback has settled (see startPlaySession's heartbeat).
let playSessionStartedAt = 0;

// ── Versioned client telemetry (ppstat) ──────────────────────────────────
// Events are queued and uploaded in small batches off the playback critical
// path. The endpoint is deliberately opt-in: set telemetryUrl (query, SDK
// option, or window.pplayer.config) to the ppstat ingest URL.
const TELEMETRY_BATCH_SIZE = 20;
const TELEMETRY_FLUSH_MS = 5000;
const TELEMETRY_MAX_QUEUE = 200;
const TELEMETRY_MAX_BODY = 60 * 1024; // Leave room in the browser's 64 KiB keepalive quota.
const TELEMETRY_MAX_PROPERTIES = 16 * 1024;
const TELEMETRY_MAX_RETRY_MS = 60000;
const TELEMETRY_CLIENT_KEY = 'pplayer.telemetryClientId';
const telemetryEncoder = new TextEncoder();
const telemetryQueue = [];
let telemetryFlushTimer = null;
let telemetryInFlight = null;
let telemetryClientIdCache = null;
let telemetrySession = null;

function telemetryClientId() {
    if (telemetryClientIdCache) return telemetryClientIdCache;
    try {
        const stored = localStorage.getItem(TELEMETRY_CLIENT_KEY);
        if (stored) {
            telemetryClientIdCache = stored;
            return stored;
        }
    } catch { /* storage may be disabled */ }
    telemetryClientIdCache = newClientId();
    try { localStorage.setItem(TELEMETRY_CLIENT_KEY, telemetryClientIdCache); } catch { /* storage may be disabled */ }
    return telemetryClientIdCache;
}

function openTelemetrySession(playConfig, sessionId) {
    const { telemetry, telemetryUrl } = sdkConfig();
    const auth = playSessionAuthFields(playConfig);
    if (telemetry === false || !telemetryUrl || !auth.txTime || !auth.txSecret) return null;
    return {
        endpoint: String(telemetryUrl), ppcenter: playConfig.ppcenter,
        fields: { ...auth, sessionId, clientId: telemetryClientId() },
        rejected: false, firstFrame: false, stallCount: 0, ice: null,
        startedAt: playStartedAt,
    };
}

function emitTelemetry(eventType, properties = {}) {
    const session = telemetrySession;
    if (!session || session.rejected || sdkConfig().telemetry === false) return;
    const event = JSON.stringify({
        eventId: newClientId(),
        eventType,
        schemaVersion: 1,
        occurredAt: new Date().toISOString(),
        path: properties.path || activePlaybackPathName || 'edge',
        properties,
    });
    if (telemetryEncoder.encode(JSON.stringify(properties)).length > TELEMETRY_MAX_PROPERTIES) return;

    let batch = telemetryQueue.at(-1);
    const bytes = telemetryEncoder.encode(event).length + 1;
    if (!batch || batch.session !== session || batch.payload || batch.events.length >= TELEMETRY_BATCH_SIZE ||
        batch.bytes + bytes > TELEMETRY_MAX_BODY) {
        if (batch && !batch.payload) batch.readyAt = Date.now();
        const prefix = JSON.stringify(session.fields).slice(0, -1) + ',"events":[';
        const headerBytes = telemetryEncoder.encode(prefix).length + 2;
        if (headerBytes + bytes > TELEMETRY_MAX_BODY) return;
        batch = {
            session, fields: session.fields, prefix, bytes: headerBytes,
            events: [], readyAt: Date.now() + TELEMETRY_FLUSH_MS, attempts: 0,
        };
        telemetryQueue.push(batch);
    }
    batch.events.push(event);
    batch.bytes += bytes;
    if (batch.events.length === TELEMETRY_BATCH_SIZE) batch.readyAt = Date.now();

    let queuedEvents = telemetryQueue.reduce((total, item) => total + item.events.length, 0);
    while (queuedEvents > TELEMETRY_MAX_QUEUE) {
        const oldest = telemetryQueue.find(item => item !== telemetryInFlight);
        queuedEvents -= oldest.events.length;
        removeTelemetryBatch(oldest);
    }
    scheduleTelemetryFlush();
}

function removeTelemetryBatch(batch) {
    const index = telemetryQueue.indexOf(batch);
    if (index !== -1) telemetryQueue.splice(index, 1);
}

function scheduleTelemetryFlush() {
    clearTimeout(telemetryFlushTimer);
    telemetryFlushTimer = null;
    if (telemetryInFlight || !telemetryQueue.length) return;
    const next = Math.min(...telemetryQueue.map(batch => batch.readyAt));
    telemetryFlushTimer = setTimeout(flushTelemetry, Math.min(0x7fffffff, Math.max(0, next - Date.now())));
}

function retryTelemetry(batch, retryAfter) {
    const now = Date.now();
    const requestedDelay = retryAfter
        ? (/^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - now)
        : 0;
    const backoff = Math.min(TELEMETRY_MAX_RETRY_MS, 1000 * 2 ** batch.attempts++);
    batch.readyAt = now + (Number.isFinite(requestedDelay) ? Math.max(requestedDelay, backoff) : backoff);
}

function refreshTelemetryToken(batch) {
    const { session, fields } = batch;
    if (session.rejected || session.fields !== fields) return;
    session.rejected = true;
    for (const batch of [...telemetryQueue]) {
        if (batch.session === session) removeTelemetryBatch(batch);
    }
    if (telemetrySession !== session) return;
    const { appId, streamName } = session.fields;
    mintViewerToken(session.ppcenter, appId, streamName, { force: true }).then(({ txTime, txSecret }) => {
        if (telemetrySession !== session) return;
        session.fields = { ...session.fields, txTime, txSecret };
        session.rejected = false;
    }).catch(() => { /* telemetry auth is best-effort */ });
}

async function sendTelemetryBatch(batch) {
    telemetryInFlight = batch;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
        const response = await fetch(batch.session.endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: batch.payload,
        });
        if (response.status === 401) {
            refreshTelemetryToken(batch);
        } else if (response.status === 429 || response.status >= 500) {
            retryTelemetry(batch, response.headers.get('Retry-After'));
        } else {
            removeTelemetryBatch(batch);
        }
    } catch {
        retryTelemetry(batch);
    } finally {
        clearTimeout(timeout);
        telemetryInFlight = null;
        scheduleTelemetryFlush();
    }
}

function flushTelemetry({ beacon = false, all = false } = {}) {
    const now = Date.now();
    if (sdkConfig().telemetry === false) {
        telemetryQueue.length = 0;
        scheduleTelemetryFlush();
        return;
    }
    if (all) {
        for (const batch of telemetryQueue) {
            if (!batch.payload) batch.readyAt = now;
        }
    }
    if (beacon) {
        for (const batch of [...telemetryQueue]) {
            if (batch.readyAt > now) continue;
            batch.payload ??= batch.prefix + batch.events.join(',') + ']}';
            const body = new Blob([batch.payload], { type: 'text/plain' });
            try {
                if (navigator.sendBeacon?.(batch.session.endpoint, body)) {
                    removeTelemetryBatch(batch);
                    continue;
                }
            } catch { /* try keepalive below */ }
            try {
                fetch(batch.session.endpoint, { method: 'POST', keepalive: true, body })
                    .then(response => {
                        if (response.status === 401) refreshTelemetryToken(batch);
                    }).catch(() => {});
            } catch { /* page unload is best-effort */ }
            removeTelemetryBatch(batch);
        }
    } else if (!telemetryInFlight) {
        const batch = telemetryQueue.find(item => item.readyAt <= now);
        if (batch) {
            batch.payload ??= batch.prefix + batch.events.join(',') + ']}';
            sendTelemetryBatch(batch);
        }
    }
    scheduleTelemetryFlush();
}

function playSessionAuthFields(playConfig) {
    return {
        appId: playConfig.appId,
        streamName: playConfig.streamName,
        txTime: playConfig.txTime,
        txSecret: playConfig.txSecret,
    };
}

function notifyPlaySessionEvent(name, ...args) {
    try {
        window.pplayer?.[name]?.(...args);
    } catch (error) {
        console.warn(`[pplayer] ${name} callback failed:`, error);
    }
}

function postPlaySession(path, body, { beacon = false } = {}) {
    if (!activePlayConfig) return;
    const url = new URL(path, activePlayConfig.ppcenter).toString();
    const payload = JSON.stringify(body);
    if (beacon && typeof navigator !== 'undefined' && navigator.sendBeacon) {
        // text/plain is CORS-safelisted, so the unload beacon is not
        // preflighted; ppcenter parses the body as JSON regardless of type.
        try { navigator.sendBeacon(url, new Blob([payload], { type: 'text/plain' })); } catch { /* best-effort */ }
        return;
    }
    try {
        fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            keepalive: true,
            body: payload,
        }).catch(() => {});
    } catch { /* best-effort */ }
}

function startPlaySession(playConfig, path, costTimeMs = 0) {
    if (!playConfig || playSessionId) return;
    playSessionId = globalThis.crypto?.randomUUID
        ? crypto.randomUUID()
        : `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    postPlaySession('/v1/play/session/start', {
        sessionId: playSessionId,
        ...playSessionAuthFields(playConfig),
        path,
        ipv4: playReportIpv4 || undefined,
        qualityLevel: currentQualityLevel(),
        costTime: costTimeMs > 0 ? costTimeMs : undefined,
    });
    telemetrySession = openTelemetrySession(playConfig, playSessionId);
    emitTelemetry('session_start', {
        path,
        costTimeMs: costTimeMs > 0 ? costTimeMs : 0,
        qualityLevel: currentQualityLevel(),
    });
    playSessionStartedAt = Date.now();
    notifyPlaySessionEvent('onPlaySessionStart', reader?.conf.url, costTimeMs, currentQualityLevel());
    if (playSessionHeartbeatTimer) clearInterval(playSessionHeartbeatTimer);
    playSessionHeartbeatTimer = setInterval(() => {
        if (!playSessionId || !activePlayConfig) return;
        const body = {
            sessionId: playSessionId,
            ...playSessionAuthFields(activePlayConfig),
            // Reflects a P2P->edge fallback since the session opened.
            path: activePlaybackPathName || 'edge',
            // Running rebuffering totals for this session.
            lagCount: lagTracker.count,
            lagDurationMs: Math.round(lagTracker.durationMs),
        };
        // Start reporting the measured P2P delay only after playback has run
        // for a minute - the first readings are noisy while the jitter buffer
        // and clock sync settle. Only fresh, plausible values may be sent:
        // an implausible one is a clock/reconnect artifact and must not enter
        // the server-side average. ppcenter keeps the last non-zero value, so
        // a heartbeat without one does not clear it.
        const p2pDelayMs = freshPlausibleP2PDelayMs();
        if (playSessionStartedAt && Date.now() - playSessionStartedAt > 60000 &&
            p2pDelayMs != null) {
            body.p2pDelayMs = Math.round(p2pDelayMs);
        }
        postPlaySession('/v1/play/session/heartbeat', body);
    }, 20000);
}

function stopPlaySession(reason = 'client_stopped', { beacon = false } = {}) {
    if (playSessionHeartbeatTimer) {
        clearInterval(playSessionHeartbeatTimer);
        playSessionHeartbeatTimer = null;
    }
    if (playSessionId && activePlayConfig) {
        emitTelemetry('session_stop', {
            endReason: reason,
            lagCount: lagTracker.count,
            lagDurationMs: Math.round(lagTracker.durationMs),
        });
        postPlaySession('/v1/play/session/stop', {
            sessionId: playSessionId,
            ...playSessionAuthFields(activePlayConfig),
            endReason: reason,
            lagCount: lagTracker.count,
            lagDurationMs: Math.round(lagTracker.durationMs),
        }, { beacon });
        notifyPlaySessionEvent('onPlaySessionEnd', Math.max(0, Date.now() - playSessionStartedAt));
    }
    flushTelemetry({ beacon, all: true });
    playSessionId = null;
    playSessionStartedAt = 0;
    telemetrySession = null;
    pendingAbrTelemetry = null;
}

// A tab closing without going through stopStream still delivers a stop via
// the unload beacon, so the online list doesn't linger on a closed tab.
window.addEventListener('pagehide', () => stopPlaySession('client_stopped', { beacon: true }));

// The player chooses a layer from its WebRTC receive stats. ppmmx applies
// the choice through SELECT_LAYER at a keyframe boundary.
const abrEngine = new ABREngine();
let playbackVisibilityRevision = 0;
abrEngine.setPageHidden(document.hidden);

// Low battery is a ceiling, not a pause: keep video playing, just never above
// 720p. (The Battery Status API is unavailable on some browsers, e.g. iOS
// Safari, in which case this policy simply does nothing.)
const LOW_BATTERY_LEVEL = 0.2;
const LOW_BATTERY_MAX_HEIGHT = 720;
let batteryManager = null;

function enforceBatteryLayerCap() {
    if (!abrEngine || !(abrEngine.maxLayerHeight > 0) || abrEngine.pendingTrackId !== null) return;
    const current = abrEngine.currentTrackId;
    if (!abrEngine.videoTrackIds.includes(current)) return;
    if (abrEngine.trackShortSide(current) <= abrEngine.maxLayerHeight) return;
    const capped = abrEngine.highestAllowedLayer();
    if (capped === null || capped === current) return;
    const decision = abrEngine.issueSwitch(capped, 'battery_cap', performance.now());
    if (!decision) return;
    switchMediaTrack(capped, ABR_REASON_AUTO_BANDWIDTH);
}

function applyBatteryPolicy() {
    const low = !!batteryManager && !batteryManager.charging &&
        Number(batteryManager.level) <= LOW_BATTERY_LEVEL;
    abrEngine.setMaxHeight(low ? LOW_BATTERY_MAX_HEIGHT : 0);
    if (low) enforceBatteryLayerCap();
}

function initBatteryPolicy() {
    if (typeof navigator === 'undefined' || typeof navigator.getBattery !== 'function') return;
    navigator.getBattery().then((battery) => {
        batteryManager = battery;
        applyBatteryPolicy();
        battery.addEventListener('levelchange', applyBatteryPolicy);
        battery.addEventListener('chargingchange', applyBatteryPolicy);
    }).catch(() => { /* unavailable / permission denied */ });
}

let pendingAbrTelemetry = null;

function completeAbrTelemetry(trackId) {
    const pending = pendingAbrTelemetry;
    if (!pending || pending.to !== trackId) return;
    pendingAbrTelemetry = null;
    if (pending.sessionId === playSessionId) {
        const { sessionId, ...properties } = pending;
        emitTelemetry('abr_switch', properties);
    }
}

function switchMediaTrack(trackId, reason, decision = null, keepTransport = false) {
    if (!controlClient) return;
    const from = abrEngine.currentTrackId;
    const recordSwitch = (to) => {
        pendingAbrTelemetry = null;
        if (reason !== ABR_REASON_AUTO_BANDWIDTH || to === from || !playSessionId) return;
        pendingAbrTelemetry = {
            ...decision, sessionId: playSessionId, from, to,
            decision: decision?.decision || (to === abrEngine.audioTrackId ||
                (from !== abrEngine.audioTrackId &&
                 abrEngine.videoTrackIds.indexOf(to) < abrEngine.videoTrackIds.indexOf(from))
                ? 'downgrade' : 'upgrade'),
            reason: decision?.reason || reason,
        };
    };
    if (trackId === abrEngine.audioTrackId) {
        if (!keepTransport && activePlaybackPathName === 'edge' && applyQualityIceTransport(trackId)) {
            reader.pendingLayerAfterTransportSwitch = {
                trackId, reason, decision, trial: null,
                backoffUntil: abrEngine.upgradeBackoffUntil, backoffMs: abrEngine.upgradeBackoffMs,
            };
            return;
        }
        recordSwitch(trackId);
        // Capture before the server pauses the video track and the element is
        // paused, while the last frame is still available.
        captureAudioOnlyCover();
        pendingLayerRender = null;
        restoreLayerRenderBuffer();
        if (abrEngine.videoTrackIds.includes(abrEngine.currentTrackId)) lastVideoTrackId = abrEngine.currentTrackId;
        // Only an ABR-chosen audio-only tier may be auto-resumed; a manual
        // audio pick or a user-paused video must stay where the user put it.
        abrEngine.audioOnlyAuto = (reason === ABR_REASON_AUTO_BANDWIDTH);
        controlClient.setMediaState({ video: 'paused', audio: 'resumed' });
        // Reflect the pause locally too: a TRACKS_INFO arriving before the
        // server's MEDIA_STATE echo must not snap currentTrackId back to video
        // and strand ABR outside the audio-only tier.
        videoPaused = true;
        abrEngine.notifyLayerSwitched(trackId);
        previousTrackType = 'audio';
        completeAbrTelemetry(trackId);
        if (from !== trackId) emitTelemetry('audio_only', { reason, from });
        return;
    }
    // A device cap (low battery -> 720p) applies to manual picks and initial
    // switches too, not just the automatic ABR path.
    if (abrEngine.maxLayerHeight > 0) {
        const shortSide = abrEngine.trackShortSide(trackId);
        if (shortSide > abrEngine.maxLayerHeight) {
            const capped = abrEngine.highestAllowedLayer();
            if (capped !== null) trackId = capped;
        }
    }
    if (!keepTransport && activePlaybackPathName === 'edge' && applyQualityIceTransport(trackId)) {
        reader.pendingLayerAfterTransportSwitch = {
            trackId, reason, decision, trial: abrEngine.upgradeTrial,
            backoffUntil: abrEngine.upgradeBackoffUntil, backoffMs: abrEngine.upgradeBackoffMs,
        };
        return;
    }
    // Leaving audio-only for a video layer: the snapshot is no longer the
    // picture the player should show.
    hideAudioOnlyCover();
    const wasAudioOnly = abrEngine.currentTrackId === abrEngine.audioTrackId;
    leaveHeavyLagAudio();
    abrEngine.audioOnlyAuto = false;
    if (trackId === abrEngine.currentTrackId && !videoPaused && decision?.reason !== 'upgrade_rollback') {
        console.log(`[Main] Ignore redundant layer switch: ${trackId} (${reason})`);
        return;
    }
    recordSwitch(trackId);
    if (videoPaused || wasAudioOnly) {
        // Audio-only pauses video but keeps the selector on the last video
        // layer. Resume media first; select only when the target differs.
        //
        // The comparison has to happen before lastVideoTrackId is updated:
        // assigning first made this condition always true, so resuming to a
        // *different* layer than the one paused on would report the switch
        // as complete locally without ever sending SELECT_LAYER, leaving
        // client and server disagreeing until the next TRACKS_INFO.
        const resumingSameLayer = (trackId === lastVideoTrackId);
        lastVideoTrackId = trackId;
        controlClient.setMediaState({ video: 'resumed' });
        videoPaused = false;
        if (wasAudioOnly) resumeVideoFromAudioOnly();
        if (resumingSameLayer) {
            abrEngine.notifyLayerSwitched(trackId);
            previousTrackType = 'video';
            completeAbrTelemetry(trackId);
            return;
        }
    } else {
        lastVideoTrackId = trackId;
    }
    controlClient.selectLayer(trackId, reason);
}

function trackClientFpsForReport(fps, sourceFps, isVideoActive) {
    if (!abrEngine) return;
    // Report low-FPS telemetry only for automatic playback.
    if (!isVideoActive || !abrEngine.isAutoMode) {
        lowFpsSamples = 0;
        lowFpsRecoverSamples = 0;
        fpsLowLatched = false;
        fpsLowReportPending = false;
        return;
    }
    // Ignore the first few seconds after the first frame: startup frames and
    // the first keyframe often make the 1Hz sample read low.
    if (firstFrameAt && Date.now() - firstFrameAt < FPS_LOW_MIN_AFTER_FIRST_FRAME_MS) {
        lowFpsSamples = 0;
        return;
    }
    // Only a decode shortfall counts: the source must itself be delivering at
    // least the threshold, otherwise (e.g. a 15fps source decoded at 15fps)
    // lowering the layer cannot raise FPS and must not report.
    if (fps > 0 && fps < FPS_LOW_THRESHOLD && sourceFps >= FPS_LOW_THRESHOLD) {
        lowFpsSamples++;
        lowFpsRecoverSamples = 0;
        if (lowFpsSamples >= FPS_LOW_CONFIRMATIONS && !fpsLowLatched) {
            fpsLowLatched = true;
            fpsLowReportPending = true;
            console.log(`[ABR] Average decoded FPS ${fps.toFixed(1)} < ${FPS_LOW_THRESHOLD} for ${FPS_LOW_CONFIRMATIONS}s (source ${sourceFps.toFixed(1)}fps); reporting fps_low to server`);
        }
        return;
    }
    lowFpsSamples = 0;
    // Re-arm only after FPS has recovered for several samples; fps<=0 is a
    // decode stall handled by StallWatchdog, not a recovery sample.
    if (fps >= FPS_LOW_THRESHOLD) {
        lowFpsRecoverSamples++;
        if (lowFpsRecoverSamples >= FPS_LOW_RECOVER_CONFIRMATIONS) {
            fpsLowLatched = false;
            fpsLowReportPending = false;
            lowFpsRecoverSamples = 0;
        }
    } else {
        lowFpsRecoverSamples = 0;
    }
}

function maybeApplyInitialHeight(whepUrl) {
    if (initialHeightApplied || videoPaused || !controlClient || !abrEngine.isAutoMode) return;
    const ids = abrEngine.videoTrackIds || [];
    if (ids.length < 2) {
        initialHeightApplied = true;
        return;
    }
    const currentId = abrEngine.currentTrackId;
    const current = abrEngine.trackRegistry[currentId];
    if (!current || current.type !== 'video') return;

    const shortSide = (t) => {
        const w = Number(t.width) || 0;
        const h = Number(t.height) || 0;
        if (w > 0 && h > 0) return Math.min(w, h);
        return w || h;
    };
    const currentShort = shortSide(current);
    const initialHeight = requestedInitialHeight(new URL(whepUrl, window.location.href).searchParams) || 1080;
    if (currentShort > 0 && currentShort <= initialHeight) {
        initialHeightApplied = true;
        return;
    }

    const currentIdx = ids.indexOf(currentId);
    if (currentIdx < 0) return;

    // Only consider layers below the current one, so this never upgrades a
    // server decision that deliberately started lower (degrade/ceiling).
    let targetId = null;
    let bestDiff = Infinity;
    for (let i = 0; i < currentIdx; i++) {
        const candidate = abrEngine.trackRegistry[ids[i]];
        if (!candidate || candidate.type !== 'video') continue;
        const short = shortSide(candidate);
        if (short <= 0) continue;
        const diff = Math.abs(short - initialHeight);
        if (diff < bestDiff) {
            bestDiff = diff;
            targetId = candidate.id;
        }
    }
    if (targetId === null || targetId === currentId) {
        initialHeightApplied = true;
        return;
    }

    initialHeightApplied = true;
    console.log(`[ABR] Initial quality target ${targetId} (closest to ${initialHeight}p), current=${currentId} ${currentShort || '?'}p`);
    // Keep the session in auto mode when correcting a high initial layer.
    const initialSwitch = abrEngine.issueSwitch(targetId, 'initial', abrNow());
    if (initialSwitch) switchMediaTrack(initialSwitch.targetTrackId, ABR_REASON_AUTO_BANDWIDTH);
}

// [Fix] Video resolution monitor: deduplicate resize events
let lastWidth = 0;
let lastHeight = 0;

video.addEventListener('resize', () => {
    const w = video.videoWidth;
    const h = video.videoHeight;
    
    // Ignore if the size did not change (filters resizes caused by metadata load or internal repaint)
    if (w === lastWidth && h === lastHeight) return;
    
    lastWidth = w;
    lastHeight = h;

    const elapsed = lastLayerSwitchAt > 0
        ? ` (${Math.round(performance.now() - lastLayerSwitchAt)}ms after layer switch)`
        : '';
    lastLayerSwitchAt = 0;
    if (pendingLayerRender &&
        w === pendingLayerRender.width && h === pendingLayerRender.height) {
        pendingLayerRender = null;
        restoreLayerRenderBuffer();
    }
    const currentTrack = abrEngine && abrEngine.trackRegistry
        ? abrEngine.trackRegistry[abrEngine.currentTrackId] : null;
    const currentW = Number(currentTrack && currentTrack.width) || 0;
    const currentH = Number(currentTrack && currentTrack.height) || 0;
    if (currentW > 0 && currentH > 0 && w === currentW && h === currentH) {
        // The selected layer is on screen now. Give it a full settle window
        // instead of judging it on zero/degraded frames observed while the
        // switch itself was still waiting for its keyframe.
        abrEngine.notifyLayerRendered();
    }
    const msg = `[Video] Resolution Changed: ${w}x${h}${elapsed}`;
    console.log(`%c${msg}`, 'color:#000;background:#fff;font-weight:700;padding:1px 3px;');
    // showToast(msg);
});

video.addEventListener('loadedmetadata', () => {
    if (video.srcObject) startupMark('media-metadata-loaded', `readyState=${video.readyState}`, startupTrace, 'media-attached');
    playbackDebugLog(`[Video] Metadata loaded. Initial size: ${video.videoWidth}x${video.videoHeight}`);
});

video.addEventListener('loadeddata', () => {
    if (video.srcObject) startupMark('media-loadeddata', `readyState=${video.readyState}`, startupTrace, 'media-attached');
});

// ✅ NEW: Monitor video state for debugging
video.addEventListener('waiting', () => {
    playbackDebugLog('[Video] State: WAITING (buffering)');
    // A stall means whatever the jitter buffer/network is doing is already
    // out of the catch-up controller's hands - don't fight browser-side
    // recovery with a stale 1.05x once it resumes.
    catchUpController.reset();
    // Only count buffering after playback was actually established (a
    // cold-start waiting before the first frame is not a rebuffer) and while
    // video is meant to be showing (a deliberate pause is not a stall).
    if ((!firstFrameDecoded && firstFrameAt === null) || videoPaused || document.hidden || streamParked) return;
    lagTracker.beginStall();
    if (heavyLagTimer === null) {
        heavyLagTimer = setTimeout(() => {
            heavyLagTimer = null;
            if (lagTracker.stalledSince === null || autoAbrHandlesStalls()) return;
            const lagDuration = endPlaybackStall();
            if (lagDuration > HEAVY_LAG_MS) enterHeavyLagAudio(lagDuration);
        }, HEAVY_LAG_MS + 1);
    }
});

function incrementPlaybackStallCount() {
    lagTracker.playbackStallCount++;
    const stallCount = statsContainer?.querySelector('[data-stall-count]');
    if (stallCount) stallCount.textContent = lagTracker.playbackStallCount;
}

function trackLowFpsStall(avgFps) {
    if (!Number.isFinite(avgFps)) return false;
    const buffering = lagTracker.stalledSince !== null || videoFreezeSince !== null;
    if (!lagTracker.observeLowFps(avgFps < FPS_LOW_THRESHOLD, buffering)) return false;
    incrementPlaybackStallCount();
    const rounded = avgFps.toFixed(2);
    const displayFps = Number(rounded) < FPS_LOW_THRESHOLD ? rounded : avgFps;
    console.log(`[Lag] Low FPS stall: avgFPS=${displayFps} threshold=${FPS_LOW_THRESHOLD} stallCount=${lagTracker.playbackStallCount}`);
    return true;
}

function endPlaybackStall(now = Date.now()) {
    const waitingSince = lagTracker.stalledSince;
    const startedAt = Math.min(waitingSince ?? now, videoFreezeSince ?? now);
    const countedByLowFps = lagTracker.lowFpsActive || lagTracker.stallOverlapsLowFps;
    videoFreezeSince = null;
    const duration = now - startedAt;
    lagTracker.endStall(now);
    if (duration >= DEFAULT_LAG_THRESHOLD_MS) {
        if (!countedByLowFps) incrementPlaybackStallCount();
        try {
            window.pplayer?.onPlaybackLag?.(reader?.conf.url, duration);
        } catch (error) {
            console.warn('[pplayer] onPlaybackLag callback failed:', error);
        }
    }
    if (waitingSince !== null && now > waitingSince && telemetrySession) {
        emitTelemetry('rebuffer', {
            count: ++telemetrySession.stallCount,
            durationMs: now - waitingSince,
            path: activePlaybackPathName || 'edge',
        });
    }
    return duration;
}

video.addEventListener('playing', () => {
    if (video.srcObject) startupMark('media-playing', `readyState=${video.readyState} hidden=${document.hidden}`, startupTrace, 'media-attached');
    playbackDebugLog('[Video] State: PLAYING');
    clearHeavyLagTimer();
    const previousCount = lagTracker.count;
    const lagDuration = endPlaybackStall();
    if (lagTracker.count > previousCount) {
        console.log(`[Lag] Rebuffering: ${lagTracker.count} event(s), ${Math.round(lagTracker.durationMs)} ms total`);
    }
    if (lagDuration > HEAVY_LAG_MS && !autoAbrHandlesStalls()) enterHeavyLagAudio(lagDuration);
});

video.addEventListener('pause', () => {
    playbackDebugLog('[Video] State: PAUSED');
    // A deliberate pause (or teardown) is not a stall.
    lagTracker.cancelStall();
    clearHeavyLagTimer();
    videoFreezeSince = null;
    handleUnexpectedVideoPause();
});

// Keep the shared media element playing so audio continues in the background.
// Hidden time should not count as a visible video stall.
document.addEventListener('visibilitychange', () => {
    playbackVisibilityRevision++;
    abrEngine.setPageHidden(document.hidden);
    if (!document.hidden) return;
    lagTracker.cancelStall();
    clearHeavyLagTimer();
    videoFreezeSince = null;
});

function showToast(text) {
    const toast = document.createElement('div');
    toast.innerText = text;
    toast.style.cssText = `
        position: absolute; top: 20px; left: 50%; transform: translateX(-50%);
        background: rgba(40, 167, 69, 0.9); color: white; padding: 10px 20px;
        border-radius: 20px; font-weight: bold; z-index: 1000; transition: opacity 0.5s;
    `;
    document.body.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = '0';
        setTimeout(() => toast.remove(), 500);
    }, 3000);
}

// iOS Safari can pause an already-playing muted inline <video> when Low Power
// Mode turns on. Keep the same WebRTC session and video element, and retry
// play() automatically. If Safari still requires a gesture, the next touch or
// key anywhere outside a control triggers the same retry.
const AUTO_RESUME_RETRY_DELAYS_MS = [300, 1000, 2500, 5000];
const AUTO_RESUME_INTENT_GUARD_MS = 1200;
const AUTO_RESUME_VIDEO_GESTURE_MS = 700;
const LIFECYCLE_RECOVERY_GRACE_MS = 2500;
let autoResumeTimer = null;
let autoResumeAttempts = 0;
let autoResumePending = false;
let autoResumeSuppressedUntil = 0;
let autoResumeUserPaused = false;
let autoResumeLastVideoGestureAt = 0;
let autoResumeBlocked = false;
let autoResumeCanvasFallback = false;
let blockedOverlay = null;
let lifecycleProbeTimer = null;
let lifecycleProbeToken = 0;
let lastDecodedVideoAt = 0;

function onCanvasFallbackUnavailable(error) {
    if (!autoResumeCanvasFallback) return;
    autoResumeCanvasFallback = false;
    console.warn('[Video] Canvas fallback failed; waiting for a tap:', error);
    setPlaybackBlocked(true);
}

function setPlaybackBlocked(blocked) {
    if (!blocked) {
        autoResumeCanvasFallback = false;
        if (typeof window !== 'undefined') window.WebRtcPresentation?.releaseCanvas?.(video);
    }
    if (autoResumeBlocked === blocked) return;
    autoResumeBlocked = blocked;
    if (!video) return;
    if (blocked) {
        if (!blockedOverlay && typeof document.createElement === 'function' &&
            video.parentElement && document.createElement) {
            const overlay = document.createElement('button');
            overlay.type = 'button';
            overlay.className = 'pplayer-tap-to-play';
            overlay.textContent = 'Tap to play';
            overlay.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;' +
                'display:flex;align-items:center;justify-content:center;padding:0;border:0;' +
                'background:rgba(0,0,0,.45);color:#fff;font:600 18px/1.2 sans-serif;' +
                'z-index:1;cursor:pointer;';
            overlay.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                autoResumePending = true;
                autoResumeAttempts = 0;
                attemptAutoResume(true);
            });
            video.parentElement.appendChild(overlay);
            blockedOverlay = overlay;
        }
        if (blockedOverlay) blockedOverlay.hidden = false;
    } else if (blockedOverlay) {
        blockedOverlay.hidden = true;
    }
}

function markIntentionalVideoPause() {
    autoResumeSuppressedUntil = Date.now() + AUTO_RESUME_INTENT_GUARD_MS;
    cancelAutoResume();
    cancelLifecycleProbe();
    setPlaybackBlocked(false);
}

function pauseVideoIntentionally() {
    markIntentionalVideoPause();
    video.pause();
}

function cancelAutoResume() {
    if (autoResumeTimer !== null) {
        clearTimeout(autoResumeTimer);
        autoResumeTimer = null;
    }
    autoResumePending = false;
    autoResumeAttempts = 0;
}

function isAudioOnlyPlayback() {
    return !!(abrEngine && abrEngine.audioTrackId !== null &&
        abrEngine.currentTrackId === abrEngine.audioTrackId);
}

function canResumeVisiblePlayback() {
    if (!video || !video.srcObject || document.hidden || streamParked) return false;
    if (videoPaused || heavyLagAudio || autoResumeUserPaused || isAudioOnlyPlayback()) return false;
    if (Date.now() < autoResumeSuppressedUntil) return false;
    if (!(reader || playbackRace || activePlaybackPath || currentMediaStream)) return false;
    return true;
}

function shouldAutoResumePlayback() {
    return canResumeVisiblePlayback() && video.paused === true;
}

function scheduleAutoResume(delay) {
    if (!autoResumePending || autoResumeTimer !== null) return;
    if (!shouldAutoResumePlayback()) return;
    autoResumeTimer = setTimeout(() => {
        autoResumeTimer = null;
        attemptAutoResume();
    }, Math.max(0, delay));
}

function attemptAutoResume(fromGesture = false) {
    if (autoResumeTimer !== null) {
        clearTimeout(autoResumeTimer);
        autoResumeTimer = null;
    }
    if (!shouldAutoResumePlayback()) {
        if (!video || !video.srcObject || !video.paused) cancelAutoResume();
        return false;
    }
    autoResumePending = true;
    autoResumeAttempts++;
    const attempt = autoResumeAttempts;
    let pending;
    try {
        pending = video.play();
    } catch (err) {
        pending = Promise.reject(err);
    }
    Promise.resolve(pending).then(() => {
        if (!video.paused) {
            console.log(`[Video] Playback resumed automatically (attempt ${attempt})`);
            cancelAutoResume();
        }
    }).catch((err) => {
        if (!shouldAutoResumePlayback()) return;
        autoResumePending = true;
        const reason = err && err.name ? err.name : String(err);
        if (reason === 'NotAllowedError') {
            if (!autoResumeCanvasFallback &&
                typeof window !== 'undefined' &&
                window.WebRtcPresentation?.forceCanvas?.(video)) {
                autoResumeCanvasFallback = true;
                console.log('[Video] Autoplay blocked by browser policy; rendering video on canvas until a tap');
            }
            if (autoResumeCanvasFallback) {
                autoResumePending = true;
                autoResumeAttempts = 0;
                return;
            }
            if (!autoResumeBlocked) {
                console.log('[Video] Autoplay blocked by browser policy; waiting for a tap');
            }
            setPlaybackBlocked(true);
        }
        const delay = AUTO_RESUME_RETRY_DELAYS_MS[attempt - 1];
        if (delay !== undefined) {
            console.warn(`[Video] Automatic resume attempt ${attempt} blocked (${reason}); retrying in ${delay}ms`);
            scheduleAutoResume(delay);
        } else {
            console.warn(`[Video] Automatic resume blocked (${reason}); waiting for a gesture or visibility change`);
        }
    });
    return true;
}

function handleUnexpectedVideoPause() {
    if (!video || !video.srcObject || document.hidden || streamParked) return;
    if (videoPaused || heavyLagAudio || autoResumeUserPaused || isAudioOnlyPlayback()) return;
    if (Date.now() < autoResumeSuppressedUntil) return;
    const hasNativeControls = typeof video.controls === 'boolean' ? video.controls : true;
    if (hasNativeControls && autoResumeLastVideoGestureAt &&
        Date.now() - autoResumeLastVideoGestureAt < AUTO_RESUME_VIDEO_GESTURE_MS) {
        autoResumeUserPaused = true;
        cancelAutoResume();
        return;
    }
    autoResumePending = true;
    autoResumeAttempts = 0;
    console.log('[Video] Playback paused unexpectedly; trying to restore it');
    attemptAutoResume();
}

function tryResumeAfterLifecycle() {
    if (document.hidden || !shouldAutoResumePlayback()) return;
    autoResumePending = true;
    autoResumeAttempts = 0;
    attemptAutoResume();
}

function cancelLifecycleProbe() {
    lifecycleProbeToken++;
    if (lifecycleProbeTimer !== null) {
        clearTimeout(lifecycleProbeTimer);
        lifecycleProbeTimer = null;
    }
}

// iOS WebKit (Safari and Chrome) can leave a backgrounded WebRTC session
// frozen after returning: the element is no longer paused, the peer may be
// disconnected/closed, and no decoded frame ever arrives again. On return,
// require fresh decoded-frame progress within a short grace period and fall
// back to the same full restart the watchdog/Stop+Start uses when it never
// arrives. A healthy background return keeps playing and is left untouched.
function scheduleLifecycleRecovery() {
    if (document.hidden || !canResumeVisiblePlayback()) return;
    if (video.paused) tryResumeAfterLifecycle();
    cancelLifecycleProbe();
    const token = lifecycleProbeToken;
    const startedAt = Date.now();
    lifecycleProbeTimer = setTimeout(() => {
        lifecycleProbeTimer = null;
        if (token !== lifecycleProbeToken || document.hidden ||
            !canResumeVisiblePlayback()) return;
        // A play() that is still blocked awaiting a gesture is not a dead
        // transport; let the auto-resume path wait for the next touch.
        if (video.paused) return;
        const pc = typeof playbackPeer === 'function' ? playbackPeer() : null;
        const pcState = pc?.connectionState;
        const pcDead = !pc || pcState === 'failed' ||
            pcState === 'closed' || pcState === 'disconnected';
        const decodedSinceVisible = lastDecodedVideoAt > startedAt;
        if (pcDead || !decodedSinceVisible) {
            console.warn(`[Lifecycle] Playback did not recover after returning ` +
                `(connection=${pcState || 'none'}, decoded=${decodedSinceVisible}); restarting stream`);
            showToast('Reconnecting...');
            startStream(lastStartManual);
        }
    }, LIFECYCLE_RECOVERY_GRACE_MS);
}

function ensurePlaybackNotPaused() {
    if (autoResumePending || autoResumeTimer !== null) return;
    if (!shouldAutoResumePlayback()) return;
    autoResumePending = true;
    autoResumeAttempts = 0;
    attemptAutoResume();
}

function onAutoResumeGesture(event) {
    if (!autoResumePending || !video || !video.paused || document.hidden) return;
    if (event && event.type === 'keydown' && event.repeat) return;
    if (event && event.target && typeof event.target.closest === 'function' &&
        event.target.closest('button, input, select, textarea, a, option, [role="button"]')) return;
    if (!shouldAutoResumePlayback()) return;
    autoResumeAttempts = 0;
    attemptAutoResume(true);
}

if (video) {
    const markVideoGesture = () => { autoResumeLastVideoGestureAt = Date.now(); };
    ['pointerdown', 'touchstart', 'mousedown', 'keydown'].forEach((name) => {
        video.addEventListener(name, markVideoGesture, true);
    });
    const onPlaybackStarted = () => {
        autoResumeUserPaused = false;
        autoResumeSuppressedUntil = 0;
        cancelAutoResume();
        setPlaybackBlocked(false);
    };
    video.addEventListener('play', onPlaybackStarted);
    video.addEventListener('playing', onPlaybackStarted);
    ['touchend', 'click', 'keydown'].forEach((name) => {
        document.addEventListener(name, onAutoResumeGesture, true);
    });
    const onLifecycleVisible = () => {
        if (document.hidden) {
            cancelLifecycleProbe();
            return;
        }
        scheduleLifecycleRecovery();
    };
    document.addEventListener('visibilitychange', onLifecycleVisible);
    if (typeof window !== 'undefined' && window.addEventListener) {
        window.addEventListener('pageshow', onLifecycleVisible);
        window.addEventListener('focus', onLifecycleVisible);
    }
}

document.getElementById('startPlay') || document.getElementById('startBtn').addEventListener('click', () => {
    startStream(true);
});
document.getElementById('stopPlay') || document.getElementById('exitBtn').addEventListener('click', stopStream);
// Enter in the Stream box starts the typed stream, same as the Start button.
if (streamInputEl) {
    streamInputEl.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            startStream(true);
        }
    });
}
let videoPauseBtn = document.getElementById("videoPauseBtn");
if (!videoPauseBtn) {
    videoPauseBtn = document.createElement("a");
    videoPauseBtn.id = "videoPauseBtn";
    videoPauseBtn.className = "waves-effect waves-light btn-small orange";
    videoPauseBtn.textContent = "⏸";
    videoPauseBtn.title = "Pause Video";
    const stopBtn = document.getElementById("stopPlay");
    if (stopBtn && stopBtn.parentNode) stopBtn.parentNode.insertBefore(videoPauseBtn, stopBtn);
}
let audioPauseBtn = document.getElementById("audioPauseBtn");
if (!audioPauseBtn) {
    audioPauseBtn = document.createElement("a");
    audioPauseBtn.id = "audioPauseBtn";
    audioPauseBtn.className = "waves-effect waves-light btn-small orange";
    audioPauseBtn.textContent = "⏸";
    audioPauseBtn.title = "Pause Audio";
    const stopBtn = document.getElementById("stopPlay");
    if (stopBtn && stopBtn.parentNode) stopBtn.parentNode.insertBefore(audioPauseBtn, stopBtn);
}
let muteBtn = document.getElementById("muteBtn");
if (!muteBtn) {
    muteBtn = document.createElement("a");
    muteBtn.id = "muteBtn";
    muteBtn.className = "waves-effect waves-light btn-small orange";
    const stopBtn = document.getElementById("stopPlay");
    if (stopBtn && stopBtn.parentNode) stopBtn.parentNode.insertBefore(muteBtn, stopBtn);
}
let snapshotBtn = document.getElementById("snapshotBtn");
if (!snapshotBtn) {
    snapshotBtn = document.createElement("a");
    snapshotBtn.id = "snapshotBtn";
    snapshotBtn.className = "waves-effect waves-light btn-small orange";
    snapshotBtn.textContent = "\u{1F4F7}";
    snapshotBtn.title = "Snapshot";
    const stopBtn = document.getElementById("stopPlay");
    if (stopBtn && stopBtn.parentNode) stopBtn.parentNode.insertBefore(snapshotBtn, stopBtn);
}
let recordBtn = document.getElementById("recordBtn");
if (!recordBtn) {
    recordBtn = document.createElement("a");
    recordBtn.id = "recordBtn";
    recordBtn.className = "waves-effect waves-light btn-small orange";
    recordBtn.textContent = "\u23FA";
    recordBtn.title = "Record 60s (WebM)";
    const stopBtn = document.getElementById("stopPlay");
    if (stopBtn && stopBtn.parentNode) stopBtn.parentNode.insertBefore(recordBtn, stopBtn);
}
videoPauseBtn.onclick = () => apiSetMediaPaused('video', !videoPaused);
audioPauseBtn.onclick = () => setMediaPaused('audio', !audioPaused);
// Client-side mute: toggles local playback volume only, independent of
// audioPauseBtn (which pauses the audio track server-side to save
// bandwidth). video starts with the `muted` attribute (autoplay policy),
// so sync the label to actual state rather than assuming unmuted.
function updateMuteBtnLabel() {
    muteBtn.innerText = video.muted ? '\u{1F507}' : '\u{1F50A}';
    muteBtn.title = video.muted ? 'Unmute' : 'Mute';
}
muteBtn.onclick = () => {
    video.muted = !video.muted;
    updateMuteBtnLabel();
};
video.addEventListener('volumechange', updateMuteBtnLabel);
updateMuteBtnLabel();
function requestPlayerFullscreen() {
    if (!video) return Promise.resolve(false);
    const request = video.requestFullscreen || video.webkitRequestFullscreen;
    if (typeof request !== 'function') return Promise.resolve(false);
    try {
        return Promise.resolve(request.call(video)).then(() => true).catch(() => false);
    } catch {
        return Promise.resolve(false);
    }
}
document.getElementById("fullscreenBtn").onclick = () => requestPlayerFullscreen();

// Snapshot/Record only make sense pinned to one explicit layer - in Auto
// (ABR) mode the resolution/bitrate can change mid-capture, so both actions
// are disabled until the user picks a layer manually. Recording in progress
// is force-stopped if the user switches back to Auto.
const RECORD_DURATION_MS = 60000;
let mediaRecorder = null;
let recordStopTimer = null;

function updateActionButtonsState() {
    const disabled = !abrEngine || abrEngine.isAutoMode;
    snapshotBtn.disabled = disabled;
    recordBtn.disabled = disabled;
    if (disabled && mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
    }
}
updateActionButtonsState();

function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function captureSnapshot() {
    if (!video.videoWidth || !video.videoHeight) return Promise.resolve(null);
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve) => {
        canvas.toBlob((blob) => {
            if (!blob) return resolve(null);
            downloadBlob(blob, `snapshot-${Date.now()}.png`);
            resolve(blob);
        }, 'image/png');
    });
}

snapshotBtn.onclick = () => {
    if (snapshotBtn.disabled) return;
    captureSnapshot();
};

function startRecording() {
    if (mediaRecorder || !video.srcObject) return;
    const captureStream = video.captureStream || video.mozCaptureStream;
    if (typeof captureStream !== 'function') {
        console.warn('[Record] captureStream not supported in this browser');
        return;
    }
    const stream = captureStream.call(video);
    const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
        .find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || 'video/webm';
    const chunks = [];
    mediaRecorder = new MediaRecorder(stream, { mimeType });
    mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
        recordBtn.classList.remove('recording');
        recordBtn.title = 'Record 60s (WebM)';
        if (recordStopTimer) {
            clearTimeout(recordStopTimer);
            recordStopTimer = null;
        }
        mediaRecorder = null;
        if (chunks.length) downloadBlob(new Blob(chunks, { type: 'video/webm' }), `record-${Date.now()}.webm`);
    };
    mediaRecorder.start();
    recordBtn.classList.add('recording');
    recordBtn.title = 'Stop Recording';
    recordStopTimer = setTimeout(() => {
        if (mediaRecorder) mediaRecorder.stop();
    }, RECORD_DURATION_MS);
}

function toggleRecording() {
    if (mediaRecorder) {
        mediaRecorder.stop();
        return false;
    }
    startRecording();
    return !!mediaRecorder;
}

recordBtn.onclick = () => {
    if (recordBtn.disabled) return;
    toggleRecording();
};

function applyLayerSelection(val) {
    if (val === "auto") {
        abrEngine.setAutoMode(true);
        if (videoPaused || abrEngine.currentTrackId === abrEngine.audioTrackId) {
            const lowestVideo = abrEngine.videoTrackIds[0];
            if (lowestVideo !== undefined) switchMediaTrack(lowestVideo, ABR_REASON_AUTO_BANDWIDTH);
        }
        if (controlClient) controlClient.setABRMode(true);
        console.log(`[UI] Switched to AUTO mode`);
    } else {
        abrEngine.setAutoMode(false);
        const trackId = parseInt(val);
        if (!isNaN(trackId) && controlClient) {
            console.log(`[UI] Manual select track: ${trackId}`);
            // Tell the engine this was a manual switch so it updates its internal state
            abrEngine.notifyManualSwitch(trackId);
            switchMediaTrack(trackId, 'manual_user');
        }
    }
    updateActionButtonsState();
    return true;
}

layerSelect.addEventListener('change', (e) => {
    applyLayerSelection(e.target.value);
});

// Tracks which codec path (see insertCodecTypeSegment above) the active
// session is using - attachSeiTimestampReader needs it to pick the right NAL
// framing (see sei-timestamp.js). No longer surfaced in the UI: with a
// single-codec deployment (see mmx logs - ppobs never publishes a /hevc or
// /h264 sub-path) the badge just repeated "Playback codec: h264" on every
// play click with no useful information behind it.
function updatePlaybackCodecStatus(codecType) {
    activePlaybackCodec = codecType;
    playbackDebugLog(`[Main] Playback codec: ${codecType}`);
}

// Codec detection (codec-capability.mjs) is local and cached for the page
// lifetime, but it is still async (mediaCapabilities.decodingInfo). Kick it
// off as soon as startStream can - before the token mint / NAT probe / play
// decision round trips - so it overlaps them instead of being one more serial
// step between the play decision and the WHEP handshake. A failed detection
// resolves to h264, the same conservative default selectPlaybackCodec uses.
let playbackCodecPromise = null;
function ensurePlaybackCodec() {
    if (!playbackCodecPromise) {
        playbackCodecPromise = Promise.resolve()
            .then(selectPlaybackCodec)
            .catch((e) => {
                console.warn('[Main] Codec capability detection failed, defaulting to h264:', e && e.message);
                return 'h264';
            });
    }
    return playbackCodecPromise;
}

function requestedInitialHeight(params) {
    const height = Math.round(Number(params.get('initialHeight')));
    return Number.isFinite(height) && height > 0 ? Math.max(144, Math.min(2160, height)) : 0;
}

// Layer labels are heights ("1080p"); a bare numeric track id is not a height.
function iceTransportForLayerHeight(height) {
    if (!Number.isFinite(height) || height <= 0) return null;
    return height >= ICE_TCP_MIN_HEIGHT ? 'tcp' : 'udp';
}

function iceTransportForQuality(quality) {
    return iceTransportForLayerHeight(qualityHeight(quality));
}

function qualityHeight(quality) {
    const raw = String(quality ?? '').trim();
    const match = /^(\d{3,4})\s*p?$/i.exec(raw);
    return match ? requestedInitialHeight(new URLSearchParams({ initialHeight: match[1] })) : 0;
}

// Platform transport is bound to the requested layer, including on reconnect.
function resolveSessionIceTransport(opts, url) {
    const fromQuality = iceTransportForQuality(opts?.quality);
    if (fromQuality) return fromQuality;
    let height = 0;
    if (url) {
        try {
            height = requestedInitialHeight(new URL(url, window.location.href).searchParams);
        } catch {}
    }
    if (!height) height = requestedInitialHeight(new URLSearchParams(window.location.search));
    // Auto playback defaults to the 1080p rung. Keep its startup transport
    // aligned with the same 720p-and-above TCP policy used by later ABR
    // switches instead of racing UDP first.
    if (!height) height = 1080;
    return iceTransportForLayerHeight(height);
}

// An explicit playback setting may select a starting layer before ICE
// establishes a usable path. Otherwise use the edge's startup policy.
function withInitialHeight(url, preferredHeight = 0) {
    const height = preferredHeight || requestedInitialHeight(new URLSearchParams(window.location.search));
    if (!height) return url;
    try {
        const parsed = new URL(url);
        if (!preferredHeight && parsed.searchParams.has('initialHeight')) return url;
        parsed.searchParams.set('initialHeight', String(height));
        return parsed.toString();
    } catch (e) {
        return url;
    }
}

function withPlatformStartupHeight(url, quality) {
    const manualHeight = qualityHeight(quality);
    if (manualHeight) return withInitialHeight(url, manualHeight);

    const requestedHeight = requestedInitialHeight(new URL(url).searchParams) ||
        requestedInitialHeight(new URLSearchParams(window.location.search)) || 1080;
    return withInitialHeight(url, Math.max(720, Math.min(1080, requestedHeight)));
}

// Picks the codec from local decode capability (codec-capability.mjs) and
// returns the full WHEP URL for the edge stream base. A codec typed in the
// Stream box (e.g. ".../hevc") takes precedence over capability detection.
async function resolveEdgeWhepUrl(edgeStreamUrl) {
    let codecType = (manualStream && manualStream.codec) || await ensurePlaybackCodec();
    // A forced /hevc must still be one the browser can actually decode: a
    // browser without HEVC decode connects the WHEP session and receives RTP
    // but renders 0 fps, which the stall watchdog then loops on. When HEVC was
    // requested but the local decode probe says h264, drop back to the h264
    // path (the multitrack origin publishes both).
    if (codecType === 'hevc' && (await ensurePlaybackCodec()) !== 'hevc') {
        console.warn('[Main] HEVC requested but this browser cannot decode HEVC; using H264');
        codecType = 'h264';
    }
    return { url: buildEdgeWhepUrl(edgeStreamUrl, codecType), codecType };
}

// One-shot recovery when the edge rejects a WHEP URL (401/403) - typically
// because the edgeStreamUrl token's 8h TTL passed mid-session and the reader's
// reconnect reused the stale URL. The edge now enforces txTime expiry, so
// rather than spin on the same URL, re-mint the viewer token (its own TTL is
// short) and re-resolve the play decision, then reconnect. Runs at most once
// per playback generation; a second rejection just surfaces the error.
async function handleEdgeAuthRejected(generation, err, platform) {
    if (generation !== readerGeneration) return;
    console.warn('[Main] edge WHEP rejected:', err);
    const cfg = activePlayConfig;
    if (!platform || edgeAuthRefreshed || !cfg || !cfg.ppcenter || !cfg.appId || !cfg.streamName) {
        statsContainer.innerHTML = `<div style="color: red; text-align: center;">Error: ${err}</div>`;
        return;
    }
    edgeAuthRefreshed = true;
    statsContainer.innerHTML = '<div style="color: #00bcd4; text-align: center;">Refreshing playback route...</div>';
    try {
        let { txTime, txSecret } = cfg;
        try {
            ({ txTime, txSecret } = await mintViewerToken(cfg.ppcenter, cfg.appId, cfg.streamName));
        } catch (e) {
            console.warn('[Main] viewer token refresh failed; re-resolving with the existing token:', e && e.message);
        }
        if (generation !== readerGeneration) return;
        await startFromPpcenter({ ...cfg, txTime, txSecret }, generation);
    } catch (e) {
        if (generation !== readerGeneration) return;
        statsContainer.innerHTML = `<div style="color: red; text-align: center;">Error: ${e.message}</div>`;
    }
}

// Platform WHEP starts a bounded transport trial for an uncached edge.
// Custom WHEP and cached edges keep the single-reader path.
function negotiateAndConnect(generation, url, codecType, platform) {
    edgeTransportRace?.cancel();
    url = platform ? withPlatformStartupHeight(url, sdkLastPlayOptions?.quality) : withInitialHeight(url);
    updatePlaybackCodecStatus(codecType);
    const trace = startupTrace;
    const rememberedTransport = platform && readRememberedIceTransport(url);
    const requestedTransport = platform ? resolveSessionIceTransport(sdkLastPlayOptions, url) : null;
    if (requestedTransport) {
        console.log(`[ICE] requested transport=${requestedTransport} (quality) stream=${manualStream?.streamName || '-'}`);
    }
    const race = platform && !rememberedTransport && !requestedTransport ? createEdgeTransportRace(url, generation) : null;
    edgeTransportRace = race;

    const createReader = (transport) => {
        const peerNumber = trace ? ++trace.peerCount : 0;
        let leg, activatedPeer;
        const isActive = () => generation === readerGeneration && reader === leg;
        const tracks = [];
        const onTrack = (evt) => {
            if (!isActive()) return;
            handleTrack(evt, leg, peerNumber);
        };
        const promote = () => {
            if (generation !== readerGeneration || !leg.pc || activatedPeer === leg.pc) return;
            activatedPeer = leg.pc;
            if (reader !== leg) {
                if (firstFrameCallbackId !== null) video.cancelVideoFrameCallback?.(firstFrameCallbackId);
                firstFrameCallbackId = null;
                firstFrameCallbackArmed = false;
                reader = leg;
                controlClient?.close();
                controlClient = null;
                edgeMediaAttachAllowed = false;
                pendingEdgeMediaStream = null;
                currentMediaStream = null;
                video.srcObject = null;
            }
            for (const evt of tracks.splice(0)) onTrack(evt);
            activate(leg);
        };
        leg = new MediaMTXWebRTCReader({
            url,
            platform,
            transport,
            layerIcePreference: platform ? requestedTransport : null,
            transportTrial: race ? transport : null,
            comparedTransports: Boolean(race),
            rememberTransport: platform && !race,
            onSessionEnd: (sessionId, renegotiating = false) => {
                if (isActive() && sessionId && controlClient?.sessionId === sessionId) {
                    if (leg.layerIcePreference === 'udp' && !leg.pendingLayerAfterTransportSwitch &&
                        videoPaused && abrEngine.currentTrackId === abrEngine.audioTrackId && abrEngine.audioTrackId !== null) {
                        leg.pendingLayerAfterTransportSwitch = {
                            trackId: abrEngine.audioTrackId, reason: abrEngine.audioOnlyAuto ? ABR_REASON_AUTO_BANDWIDTH : 'manual_user',
                            trial: null, backoffUntil: abrEngine.upgradeBackoffUntil, backoffMs: abrEngine.upgradeBackoffMs,
                        };
                    }
                    if (renegotiating) {
                        // Keep the control socket alive across the WHEP session
                        // swap: detach it from the dying session and re-attach
                        // once the new session is ready.
                        return controlClient.detach();
                    }
                    controlClient.close();
                    controlClient = null;
                    layerSelect.disabled = true;
                    wsStatusDot.classList.remove('ws-connected');
                    wsStatusDot.classList.add('ws-disconnected');
                }
            },
            onTransportFailure: () => {
                if (!isActive() || !abrEngine.isAutoMode || document.hidden || streamParked ||
                    (videoPaused && !abrEngine.audioOnlyAuto)) return false;
                const pending = leg.pendingLayerAfterTransportSwitch;
                const trial = pending ? pending.trial : abrEngine.upgradeTrial;
                if (!trial) return false;
                abrEngine.upgradeTrial = trial;
                abrEngine.rollbackUpgrade();
                const track = trial.fromTrack || abrEngine.trackRegistry[trial.from];
                const height = trackShortSide(track) || 360;
                const transport = track?.type === 'audio' ? 'udp' : iceTransportForLayerHeight(height);
                leg.layerIcePreference = transport;
                leg.forceTcp = transport === 'tcp';
                leg.conf.url = withInitialHeight(leg.conf.url, height);
                leg.pendingLayerAfterTransportSwitch = {
                    trackId: trial.from, reason: ABR_REASON_AUTO_BANDWIDTH,
                    decision: { decision: 'downgrade', reason: 'upgrade_rollback' }, trial: null,
                    backoffUntil: abrEngine.upgradeBackoffUntil, backoffMs: abrEngine.upgradeBackoffMs,
                };
                return true;
            },
            videoCodec: codecType,
            maxBitrate: EDGE_MAX_BITRATE_KBPS,
            insertableStreams: true, // The selected reader consumes both tracks for SEI/audio.
            onTiming: (name, extra, since, attempt) => {
                const prefix = `peer${peerNumber}.attempt${attempt}.`;
                startupMark(prefix + name, extra, trace, since ? prefix + since : '');
            },
            onICEConnected: (pc) => {
                if (race?.pending()) race.sample(transport, pc);
                else if (!platform && isActive()) maybeEarlyTcpFallback(pc, generation);
            },
            onPeerConnected: (pc) => {
                if (race?.pending()) race.connected(transport, pc);
                else if (race && isActive() && activePlaybackPath !== leg) promote();
            },
            onTrack: (evt) => {
                if (race?.pending() && !race.isChosen(transport)) tracks.push(evt);
                else onTrack(evt);
            },
            onError: (err, httpStatus) => {
                tracks.length = 0;
                if (transport === 'udp' && httpStatus && race?.pending()) race.finish();
                if (race?.pending() && race.failed(transport)) return;
                if (isActive()) handleError(err, httpStatus);
            },
            onStreamUnavailable: (err) => {
                if (!isActive()) return;
                console.warn('[Main] stream is offline (persistent 404); stopped retrying until a new play request:', err);
                stopPlaySession('stream_unavailable');
                if (statsContainer) {
                    statsContainer.innerHTML = '<div style="color: #ff9800; text-align: center;">Stream offline - press Play to retry</div>';
                }
            },
            onUnauthorized: (err) => {
                if (transport === 'udp' && race?.pending()) race.finish();
                if (race?.pending() && race.failed(transport)) return;
                if (isActive()) handleEdgeAuthRejected(generation, err, platform);
            },
            onConnected: () => {
                if (!race?.pending() && isActive()) promote();
            },
        });
        race?.add(transport, leg, promote, () => { tracks.length = 0; });
        return leg;
    };

    function handleTrack(evt, leg, peerNumber) {
            if (evt.track.kind === 'video') {
                trace?.videoFrames.clear();
                // A new video track means a new session/transport (including
                // the mid-session TCP re-negotiation): no old layer render or
                // RTT streak carries over to it.
                pendingLayerRender = null;
                restoreLayerRenderBuffer();
                mediaRttHighStreak = 0;
            }
            if (evt.track.kind === 'video' || evt.track.kind === 'audio') {
                if (evt.streams[0]) currentMediaStream = evt.streams[0];
                const stream = evt.streams[0] || currentMediaStream;
                if (stream) {
                    if (edgeMediaAttachAllowed) {
                        attachEdgeMedia(stream, generation);
                    } else {
                        pendingEdgeMediaStream = stream;
                    }
                }
            }
            // The reader above enables encodedInsertableStreams for the SEI
            // reader. Chrome then holds the audio receiver too until something
            // consumes its encoded stream - attach the passthrough or audio is
            // received but never decoded (audible silence, zero samples).
            if (evt.track.kind === 'audio' && evt.receiver) {
                if (attachPassthroughTransform(evt.receiver)) {
                    playbackDebugLog('[EncodedStreams] audio passthrough attached');
                }
            }
            if (evt.track.kind === 'video' && evt.receiver && evt.receiver !== seiReaderReceiver) {
                const prefix = `peer${peerNumber}.attempt${leg.timingAttempt}.`;
                if (attachSeiTimestampReader(evt.receiver, (ts) => {
                    reportP2PDelay(ts, 'sei');
                }, activePlaybackCodec, (frame) => {
                    if (generation !== readerGeneration || evt.receiver !== seiReaderReceiver) return;
                    recordStartupVideoFrame(frame, prefix, trace);
                }, (fps) => {
                    const pc = leg.pc;
                    if (generation === readerGeneration && evt.receiver === seiReaderReceiver && pc) {
                        nominalFpsByPeer.set(pc, { fps, trackId: abrEngine.currentTrackId });
                    }
                })) {
                    seiReaderReceiver = evt.receiver;
                    playbackDebugLog('[SEI] abs-timestamp reader attached');
                }
            }
    }

    function handleError(err, httpStatus) {
            console.error("Reader Error:", err);

            // The edge answers 404 when nothing is published on the codec path
            // we picked. A publisher that left HEVC/H264 multitrack off sits on
            // the bare ".../{stream}" path (no codec segment), and a stream
            // without an HEVC ladder has no ".../hevc" path, so step down
            // hevc -> h264 -> bare instead of retrying a path that cannot exist.
            if (httpStatus === 404 && codecPathFallback) {
                const next = nextCodecPathCandidate(url);
                if (next) {
                    console.warn(`[Main] no stream on ${url}; trying ${next.url}`);
                    if (reader) reader.close();
                    negotiateAndConnect(generation, next.url, next.codecType, platform);
                    return;
                }
            }

            // One-shot HEVC->H264 fallback (design doc §4.4 "playback failure downgrade"):
            // only for a codec/SDP negotiation failure, not a plain network
            // error, and only before any media has ever flowed on this
            // session (an established HEVC session losing its connection
            // should reconnect as HEVC, not silently downgrade).
            const looksLikeCodecFailure = /sdp|codec|not acceptable|406/i.test(String(err));
            if (codecType === 'hevc' && !hevcFallbackUsed && looksLikeCodecFailure &&
                (!reader || !reader.pc || reader.pc.connectionState !== 'connected')) {
                hevcFallbackUsed = true;
                console.warn('[Main] HEVC negotiation failed, falling back to H264 once:', err);
                const fallbackUrl = stripCodecTypeSegment(url);
                reader?.close();
                negotiateAndConnect(generation, insertCodecTypeSegment(fallbackUrl, 'h264'), 'h264', platform);
                return;
            }

            statsContainer.innerHTML = `<div style="color: red; text-align: center;">Error: ${err}</div>`;
            // Report the failed connection (no frame ever arrived on this path).
            reportPlayOutcome(activePlayConfig, activePlaybackPathName || 'edge', { isOK: false, reason: String(err) });
    }

    function activate(reader) {
        activePlaybackPath = reader;
        activePlaybackPathName = 'edge';
        const bufferApi = applyPlayoutBuffer(reader.pc, bufferMs);
        playbackDebugLog('[Buffer] configured=' + bufferMs + 'ms appliedVia=' + (bufferApi ?? 'unavailable'));
        const sessionId = reader.sessionId;
        playbackDebugLog(`[Glue] WHEP Connected. SessionID: ${sessionId}`);
        startupMark('whep-connected');
        if (window.parent) window.parent.postMessage('mmxplayer-connected', '*');
        if (sessionId) {
            openControlClientWhenConnected(reader, reader.conf.url, sessionId, generation);
        } else {
            edgeMediaAttachAllowed = true;
            if (pendingEdgeMediaStream) attachEdgeMedia(pendingEdgeMediaStream, generation);
        }
    }

    reader = createReader(race ? 'udp' : requestedTransport || rememberedTransport || undefined);
    if (race) createReader('tcp');
}

// mmx only accepts the ABR control WebSocket once the WHEP session's own
// ICE/DTLS handshake has finished (session.abrReady), and it holds the request
// in a poll for up to abrReadyWaitTimeout (5s) before answering 409 if it hasn't.
// onConnected fires as soon as the WHEP answer is applied - well before that -
// so dialing the control WS there races mmx's handshake and, on every loss,
// costs a 5s server-side hold plus the client's 3s reconnect backoff before the
// session is even usable. Wait for the reader's peer connection to actually
// report 'connected' (the same event that flips mmx's abrReady), then dial once.
// One-shot diagnostic for the remaining startup cost: log the ICE candidate
// pair actually carrying media (types, protocol, addresses, RTT). The
// server-side log shows a host/fe80 local candidate and a ~370ms RTCP RTT,
// which this confirms or refutes from the viewer's own stats.
// Prefer the transport's selected pair ID, then the selected or nominated
// flags exposed by older stats implementations.
function selectedCandidatePairOf(stats) {
    const byId = new Map();
    let selectedPairId = null;
    let selectedPair = null;
    let nominatedPair = null;

    stats.forEach((r) => {
        byId.set(r.id, r);
        if (r.type === 'transport' && r.selectedCandidatePairId) {
            selectedPairId = r.selectedCandidatePairId;
        }
        if (r.type === 'candidate-pair') {
            if (r.selected === true && r.state === 'succeeded') selectedPair = r;
            if (r.nominated === true && r.state === 'succeeded') nominatedPair = r;
        }
    });

    return {
        pair: (selectedPairId && byId.get(selectedPairId)) ||
            selectedPair || nominatedPair || null,
        byId,
    };
}

function candidatePairProtocol(pair, byId) {
    return String(byId.get(pair.remoteCandidateId)?.protocol ||
        byId.get(pair.localCandidateId)?.protocol || '').toLowerCase();
}

// Report startup evidence from the selected ICE pair.
function logSelectedCandidatePair(pc) {
    if (!pc || typeof pc.getStats !== 'function') return Promise.resolve(null);
    return pc.getStats().then((stats) => {
        const { pair, byId } = selectedCandidatePairOf(stats);
        if (pair?.state !== 'succeeded') return null;
        const local = byId.get(pair.localCandidateId);
        const remote = byId.get(pair.remoteCandidateId);
        const label = (c) => c
            ? `${c.candidateType || '?'} ${c.protocol || '?'} ${c.address || c.ip || '?'}:${c.port || '?'}`
            : '?';
        const rttMs = Number.isFinite(pair.currentRoundTripTime) && pair.currentRoundTripTime > 0
            ? pair.currentRoundTripTime * 1000 : null;
        const protocol = candidatePairProtocol(pair, byId);
        playbackDebugLog('[ICE] selected pair:', {
            local: label(local),
            remote: label(remote),
            currentRoundTripTimeMs: rttMs,
        });
        return { rttMs, protocol, incomingBps: pair.availableIncomingBitrate };
    }).catch(() => null);
}

function createEdgeTransportRace(url, generation) {
    const legs = {};
    let chosen;
    let done = false;
    const pending = () => !done && generation === readerGeneration;
    const timer = setTimeout(() => {
        if (!pending()) return finish(null, false);
        if (!chosen && legs.tcp?.ready) {
            chosen = 'tcp';
            legs.tcp.promote();
        }
        finish(chosen || 'udp');
    }, 2500);

    function finish(transport = chosen, cache = true) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (edgeTransportRace === race) edgeTransportRace = null;
        for (const [name, leg] of Object.entries(legs)) {
            if (name === transport) {
                leg.reader.conf.transportTrial = null;
                leg.reader.conf.rememberTransport = true;
            } else {
                leg.reader.close();
                leg.clearTracks();
            }
        }
        if (cache && transport && legs[transport]?.ready) {
            rememberIceTransport(url, transport);
            console.log(`[ICE] startup transport=${transport}`, { udpRttMs: legs.udp?.rtt ?? null, tcpRttMs: legs.tcp?.rtt ?? null });
        }
    }

    function evaluate() {
        if (!pending()) return;
        const { udp, tcp } = legs;
        if (!udp || !tcp) return;
        const tcpWins = tcp.ready && (udp.failed ||
            (udp.rtt > 0 && tcp.rtt > 0 && udp.rtt - tcp.rtt >= 100 && tcp.rtt <= udp.rtt * 0.7));
        if (tcpWins) {
            chosen = 'tcp';
            tcp.promote();
            finish('tcp');
        } else if (udp.ready && !chosen) {
            chosen = 'udp';
            udp.promote();
            if (tcp.failed) finish('udp');
        }
    }

    const race = {
        pending,
        isChosen: name => chosen === name,
        add(name, reader, promote, clearTracks) { legs[name] = { reader, promote, clearTracks }; },
        sample(name, pc) {
            logSelectedCandidatePair(pc).then((sample) => {
                if (!pending() || legs[name]?.reader.pc !== pc || sample?.protocol !== name || !(sample.rttMs > 0)) return;
                legs[name].rtt = sample.rttMs;
                evaluate();
            });
        },
        connected(name, pc) {
            if (!pending() || legs[name]?.reader.pc !== pc) return;
            legs[name].ready = true;
            legs[name].failed = false;
            race.sample(name, pc);
            evaluate();
        },
        failed(name) {
            legs[name].failed = true;
            legs[name].ready = false;
            legs[name].rtt = null;
            if (name === 'tcp') legs.tcp.reader.close();
            if (name === 'udp' && chosen === 'udp') chosen = undefined;
            if (name === 'tcp' && chosen === 'udp') finish('udp');
            else if (legs.udp?.failed && legs.tcp?.failed) {
                finish('udp', false);
                return name !== 'udp';
            } else evaluate();
            return name === 'tcp' || chosen === 'tcp';
        },
        finish() { finish(chosen || 'udp'); },
        cancel() { finish(null, false); },
    };
    return race;
}

function observeTelemetryIce(pc, pair, byId) {
    const session = telemetrySession;
    if (!session || pair?.state !== 'succeeded') return;
    const protocol = candidatePairProtocol(pair, byId);
    if (!protocol || (session.ice?.pc === pc && session.ice.id === pair.id)) return;
    session.ice = { pc, id: pair.id };
    emitTelemetry('ice_transport', {
        protocol,
        rttMs: Number.isFinite(pair.currentRoundTripTime) ? pair.currentRoundTripTime * 1000 : 0,
        incomingBps: Number(pair.availableIncomingBitrate) || 0,
        path: activePlaybackPathName || 'edge',
    });
}

function shouldTryTcp(selected, threshold) {
    return selected?.protocol === 'udp' &&
        Number.isFinite(selected.rttMs) && selected.rttMs > threshold &&
        Number.isFinite(selected.incomingBps) &&
        selected.incomingBps >= TCP_FALLBACK_MIN_INCOMING_BPS;
}

function trackShortSide(track) {
    const w = Number(track?.width) || 0;
    const h = Number(track?.height) || 0;
    return w > 0 && h > 0 ? Math.min(w, h) : (w || h);
}

function applyQualityIceTransport(trackId) {
    const track = abrEngine.trackRegistry?.[trackId];
    if (!track || !reader?.conf.platform || activePlaybackPath !== reader ||
        reader.conf.transportTrial != null || reader.pc?.connectionState !== 'connected') return false;
    const height = track.type === 'audio' ? 360 : trackShortSide(track);
    const transport = track.type === 'audio' ? 'udp' : iceTransportForLayerHeight(height);
    // Do not retry a failed preference on every switch within the same band.
    if (!transport || reader.layerIcePreference === transport) return false;
    return reader.restartWithTransport(transport, height);
}

function retryStartupOverTcp(reader, selected) {
    const threshold = clampTcpFallbackRtt(sdkConfig().tcpFallbackRttMs);
    if (firstFrameAt !== null || !shouldTryTcp(selected, threshold) || reader.forceTcp || reader.tcpFallbackAttempted ||
        reader.lastAnswerHasTcp !== true || !reader.canSwitchTransport()) return false;

    console.warn(`[ICE] selected UDP RTT ${Math.round(selected.rttMs)}ms > ${threshold}ms; retrying over TCP`);
    pendingEdgeMediaStream = null;
    return reader.restartWithTcp();
}

// Early version: ICE just connected, before DTLS. Restarting now avoids
// paying the slow UDP DTLS handshake only to switch afterwards.
function maybeEarlyTcpFallback(pc, generation) {
    if (generation !== readerGeneration) return;
    if (!reader || reader.pc !== pc) return;
    if (reader.forceTcp || reader.tcpFallbackAttempted || reader.tcpEarlyChecked) return;
    reader.tcpEarlyChecked = true;
    if (!reader.sessionUrl) return;

    logSelectedCandidatePair(pc).then((selected) => {
        if (generation !== readerGeneration || !reader || reader.pc !== pc) return;
        retryStartupOverTcp(reader, selected);
    });
}

function openControlClientWhenConnected(reader, whepUrl, sessionId, generation) {
    const pc = reader.pc;
    const trace = startupTrace;
    const open = () => {
        if (generation !== readerGeneration || reader !== activePlaybackPath) return;
        startupMark('pc-connected', '', trace);
        startupMark('selected-pair-check-start', '', trace);
        logSelectedCandidatePair(pc).then((selected) => {
            if (generation !== readerGeneration || reader !== activePlaybackPath || reader.pc !== pc) return;
            startupMark('selected-pair-check-ready', '', trace, 'selected-pair-check-start');
            if (!reader.conf.platform && retryStartupOverTcp(reader, selected)) return;
            if (reader.conf.platform && !reader.conf.comparedTransports &&
                selected?.rttMs > clampTcpFallbackRtt(sdkConfig().tcpFallbackRttMs)) {
                // Re-measure on the next play without interrupting this one.
                rememberIceTransport(whepUrl, null);
            }
            edgeMediaAttachAllowed = true;
            if (pendingEdgeMediaStream) attachEdgeMedia(pendingEdgeMediaStream, generation);
            initControlClient(whepUrl, sessionId);
        });
    };
    if (!pc || pc.connectionState === 'connected') {
        open();
        return;
    }
    const onState = () => {
        if (pc.connectionState !== 'connected') return;
        pc.removeEventListener('connectionstatechange', onState);
        open();
    };
    pc.addEventListener('connectionstatechange', onState);
}

function resetSessionState() {
    previousTrackType = null;
    currentMediaStream = null;
    lastDecodedVideoAt = 0;
    firstFrameDecoded = false;
    firstFrameCallbackArmed = false;
    if (firstFrameCallbackId !== null) video.cancelVideoFrameCallback?.(firstFrameCallbackId);
    firstFrameCallbackId = null;
    edgeMediaAttachAllowed = false;
    pendingEdgeMediaStream = null;
    lastP2PDelayMs = null;
    lastP2PDelayAt = 0;
    lastP2PDelaySource = null;
    lastFrameTimestampInfo = null;
    seiReaderReceiver = null;
    p2pSeiReaderAttached = false;
    p2pSeiZeroDecodeStreak = 0;
    p2pSeiWatchdogTrip = null;
    lowFpsSamples = 0;
    lowFpsRecoverSamples = 0;
    fpsLowLatched = false;
    fpsLowReportPending = false;
    initialHeightApplied = false;
    negotiatedCodecs = { audio: null, video: null };
    hevcFallbackUsed = false;
    codecPathFallback = false;
    lastStats = {
        videoBytes: 0, audioBytes: 0,
        videoPacketsLost: 0, audioPacketsLost: 0,
        videoPacketsReceived: 0, audioPacketsReceived: 0,
        timestamp: 0,
    };
    decodedFpsAverager.reset();
    resetLossTotals();
    catchUpController.reset();
    stallWatchdog.reset();
    lagTracker.reset();
}

// A signed P2P link is a URL that carries all five ppcenter params (see
// parsePlayRequest). A partial one is a malformed link, not a normal page:
// report exactly what is wrong in the stats panel - which is always on screen
// - rather than an alert() the viewer has to dismiss first.
function showLinkNotice(message) {
    if (!statsContainer) return;
    const example = 'https://pplayer.pp-cdn.org/?ppcenter=https://api.pp-cdn.org'
        + '&amp;appId=&lt;appId&gt;&amp;streamName=&lt;tableId&gt;-&lt;view&gt;'
        + '&amp;txTime=&lt;hex&gt;&amp;txSecret=&lt;hmac&gt;';
    statsContainer.innerHTML =
        '<div style="padding: 4px;">' +
        '<div style="color: #ffc107; font-weight: bold; margin-bottom: 6px;">Cannot start playback</div>' +
        `<div style="color: #ffc107; margin-bottom: 10px;">${message}</div>` +
        '<div style="color: #888; font-size: 12px; line-height: 1.5;">Signed-link format:<br>' +
        `<code style="word-break: break-all;">${example}</code></div>` +
        '</div>';
}

// The player has three entry points:
//  - the five ppcenter params (signed link): ppcenter's decision names the edge
//    stream base (edgeStreamUrl) + whether P2P is available, and the codec is
//    chosen locally (see startDirectStream).
//  - ?url=<complete WHEP URL>: a direct preview URL (the console's live preview
//    uses this - see PublishSessionsPanel). It is already codec-specific and
//    signed, so it is played verbatim.
//  - the Stream box: a manually typed appId/streamName[/codec]. It is the
//    fallback for a bare page (the console homepage links here with no params)
//    and the override a manual Start uses.
//
// parsePlayRequest enforces all-or-nothing on the five parameters, so a
// half-filled query string is a hard error rather than a silent fallback.
//
// forceManual is set by the Start button (and by a watchdog restart of a manual
// session): it plays whatever is in the Stream box, overriding any signed-link /
// ?url= parameters still in the query string. The automatic start on page open
// passes false so a shared link keeps its precedence.
async function startStream(forceManual = false) {
    const trace = startupBegin();
    stopStream();
    const generation = ++readerGeneration;
    edgeAuthRefreshed = false;

    const params = new URLSearchParams(window.location.search);
    const ppcenter = (params.get('ppcenter') || '').trim() || DEFAULT_PPCENTER;

    let playConfig;
    let linkError = null;
    try {
        playConfig = parsePlayRequest(window.location.search);
    } catch (error) {
        // A partial link is malformed, but a manual Start can still recover by
        // playing what is in the Stream box, so defer the error instead of
        // returning here.
        linkError = error;
    }
    const directUrl = playConfig ? null : (params.get('url') || '').trim();

    // WHEP is the only pull format: a ?url= that is not a WHEP URL is refused
    // with an explicit message instead of being handed to the WHEP reader.
    if (directUrl && !forceManual && !isWhepUrl(directUrl)) {
        showLinkNotice(WHEP_ONLY_MESSAGE);
        return;
    }

    // The Stream box is authoritative for a manual Start and for the bare page
    // (no signed link, no ?url=). A signed link / ?url= opened automatically
    // keeps its own parameters and clears any stale box codec override.
    let manual = null;
    const boxUsable = forceManual || (!playConfig && !directUrl && !linkError);
    if (boxUsable) {
        manual = parseStreamInput(streamInputEl && streamInputEl.value);
        if (!manual) {
            showLinkNotice(linkError ? linkError.message
                : looksLikeUrl(streamInputEl && streamInputEl.value) ? WHEP_ONLY_MESSAGE
                : 'Enter a stream as appId/streamName (optionally append /h264 or /hevc)');
            return;
        }
        manualStream = manual;
        lastStartManual = true;
    } else if (linkError) {
        // Malformed link on automatic start: surface it rather than silently
        // falling back to the box's demo stream.
        showLinkNotice(linkError.message);
        return;
    } else {
        // A signed link may carry the stream's codec (?codec=h264|hevc), e.g.
        // the console preview stamps the origin's multitrack path. Honor it so
        // an HEVC stream skips the H264-only P2P attempt and the edge URL keeps
        // the origin's actual codec. The box's own text is not used here.
        const codecParam = (params.get('codec') || '').trim().toLowerCase();
        manualStream = (playConfig && (codecParam === 'h264' || codecParam === 'hevc'))
            ? { appId: playConfig.appId, streamName: playConfig.streamName, codec: codecParam }
            : null;
        lastStartManual = false;
    }

    resetSessionState();
    // Local and cached: start it now so it runs in parallel with the token /
    // probe / decision round trips below (see ensurePlaybackCodec).
    ensurePlaybackCodec();

    if (manual) {
        const { appId, streamName } = manual;
        console.log(`[Main] playing Stream box: ${appId}/${streamName}` +
            (manual.codec ? `/${manual.codec}` : '') + ` @ ${ppcenter}`);
        try {
            startTimeSync(ppcenter);
            await startFromPpcenter({
                ppcenter, appId, streamName, codec: manual.codec,
                clientId: newClientId(), requestRegion: '',
            }, generation);
        } catch (error) {
            if (generation !== readerGeneration) return;
            console.warn('[Main] Stream box playback failed:', error);
            showLinkNotice(`could not start ${appId}/${streamName} (${error.message})`);
        }
        return;
    }

    if (playConfig) {
        startupMark('token', '(provided)', trace);
        startTimeSync(playConfig.ppcenter);
        await startFromPpcenter(playConfig, generation);
        return;
    }
    if (directUrl) {
        startTimeSync(ppcenter);
        await startDirectWhepUrl(directUrl, generation, ppcenter);
        return;
    }
}

// Plays a complete WHEP URL verbatim (the console's ?url= preview). It is
// already codec-specific and signed, so the codec is read off the URL and the
// URL is NOT rewritten - rewriting the codec segment would invalidate its
// signature.
//
// The console preview is a real viewer connection, so it is counted in the
// pull-stream statistics like any signed link: appId/streamName come from the
// signed WHEP path, and a viewer token for the session/outcome endpoints is
// minted from POST /v1/play/link. The WHEP URL's own txSecret cannot be reused
// for that - it is signed over the codec-suffixed path, not the appId/stream
// pair those endpoints verify against. Reporting is best-effort: if the mint
// fails the preview still plays, just uncounted.
async function startDirectWhepUrl(rawUrl, generation, ppcenter) {
    const trace = startupTrace;
    const explicitCodec = String(rawUrl).match(/\/(h264|hevc)\/whep(?:\?|$)/);
    const codecType = explicitCodec ? explicitCodec[1] : 'h264';

    playOutcomeReported = false;
    playOutcomeCondition = null;
    playStartedAt = Date.now();
    firstFrameAt = null;
    playReportIpv4 = '';
    activePlayConfig = null;
    try {
        activeEdgeNodeName = new URL(rawUrl).host;
    } catch {
        activeEdgeNodeName = '';
    }
    const { appId, streamName } = parseWhepStreamInfo(rawUrl);
    if (appId && streamName) {
        try {
            const token = await mintViewerToken(ppcenter, appId, streamName);
            const { txTime, txSecret } = token;
            startupMark('token', token.cached ? '(cached)' : '(minted)', trace);
            if (generation !== readerGeneration) return;
            activePlayConfig = {
                ppcenter, appId, streamName, txTime, txSecret,
                clientId: newClientId(), requestRegion: '',
            };
        } catch (error) {
            console.warn('[Main] preview viewer token unavailable; preview will not be counted:', error && error.message);
        }
    }

    if (generation !== readerGeneration) return;
    statsContainer.innerHTML = '<div style="color: #00bcd4; text-align: center;">Connecting WHEP...</div>';
    negotiateAndConnect(generation, rawUrl, codecType, isPlatformWhepUrl(rawUrl));
    lastStats.timestamp = Date.now();
    statsInterval = setInterval(updateStats, 1000);
}

// Pulls appId/streamName out of a signed WHEP URL's path
// (https://<host>/{appId}/{streamName}/{codec}/whep?...), so the console
// preview can be attributed to the right stream in the pull statistics. Any
// trailing codec segment is optional; a bare /{appId}/{streamName}/whep works
// too.
function parseWhepStreamInfo(rawUrl) {
    try {
        const segments = new URL(rawUrl).pathname.split('/').filter(Boolean);
        if (segments[segments.length - 1] === 'whep') segments.pop();
        if (['h264', 'hevc', 'av1'].includes(segments[segments.length - 1])) segments.pop();
        const streamName = segments.pop() || '';
        const appId = segments.pop() || '';
        return { appId, streamName };
    } catch {
        return { appId: '', streamName: '' };
    }
}

// The edge node name shown in the stats panel. ppcenter now returns it with
// the play decision; older builds only carry the signed WHEP host, which is
// still a useful identifier. P2P pulls deliberately show an empty value.
function edgeNodeNameFromDecision(decision) {
    const name = (decision && decision.edge && decision.edge.nodeName) || '';
    if (name) return String(name);
    const url = (decision && decision.edgeStreamUrl) || '';
    try {
        return url ? new URL(url).host : '';
    } catch {
        return '';
    }
}

// Clock calibration runs for every playback mode: the delay figures are
// meaningless without it (see reportP2PDelay). Failure is non-fatal -
// playback continues and P2P Delay falls back to the RTT estimate.
function startTimeSync(ppcenter) {
    timeSync = new TimeSync({ ppcenter });
    timeSync.start().catch((e) => {
        console.warn('[TimeSync] calibration unavailable:', e && e.message);
    });
}

async function startFromPpcenter(playConfig, generation) {
    const trace = startupTrace;
    const cfg = sdkConfig();
    if (cfg.natProbeGraceMs !== undefined) natProbeGraceMs = clampNatProbeGrace(cfg.natProbeGraceMs);
    playOutcomeReported = false; // one connection report per play
    playOutcomeCondition = null;
    // Pull-stream measures: costTime is from here to the first decoded frame.
    playStartedAt = Date.now();
    firstFrameAt = null;
    activePlayConfig = playConfig;
    playReportIpv4 = '';
    statsContainer.innerHTML = '<div style="color: #00bcd4; text-align: center;">Requesting playback route...</div>';

    // The NAT probe only matters for P2P; when the viewer unchecked it there
    // is nothing to ask ppcenter for, so skip the round trip entirely. P2P also
    // carries H264 only, so an HEVC stream (typed in the box or stamped by the
    // console preview) must go straight to the edge instead of a doomed P2P
    // attempt - requesting without the p2p capability makes ppcenter answer
    // edge-only.
    const wantP2P = shouldAttemptP2P(playConfig.codec || manualStream?.codec);

    const abortController = new AbortController();
    const { signal } = abortController;
    playRequestAbortController = abortController;
    const isCurrent = () => !signal.aborted && playRequestAbortController === abortController && generation === readerGeneration;
    try {
        let initialDecision;
        if (!playConfig.txTime || !playConfig.txSecret) {
            startupMark('play-link-start', '', trace);
            const token = await mintViewerToken(playConfig.ppcenter, playConfig.appId, playConfig.streamName, {
                signal, decision: { codec: playConfig.codec, requestRegion: playConfig.requestRegion, preferP2P: wantP2P },
            });
            if (!isCurrent()) return;
            const { txTime, txSecret } = token;
            playConfig = activePlayConfig = { ...playConfig, txTime, txSecret };
            initialDecision = token.decision;
            startupMark('token', token.cached ? '(cached)' : initialDecision ? '(minted with decision)' : '(minted)', trace);
        }
        const decisionStart = initialDecision ? 'play-link-start' : 'decision-request-start';
        if (!initialDecision) startupMark('decision-request-start', '', trace);
        let decision = initialDecision || await requestPlayDecisionWithRetry(playConfig, {
            signal,
            preferP2P: wantP2P,
            onRetry: (attempt) => {
                // Transient no_edge_available: ppcenter hasn't seen the
                // stream's Origin yet (publisher just (re)connected or
                // switched transport). Show it as progress rather than a
                // failure - the retry usually succeeds within a few seconds.
                if (!isCurrent()) return;
                statsContainer.innerHTML = `<div style="color: #00bcd4; text-align: center;">Waiting for stream... (retry ${attempt})</div>`;
            },
        });
        if (!isCurrent()) return;

        // Older backends omit the flag: keep their edge route, not a speculative probe.
        if (wantP2P && decision.p2pProbeRequired === true) {
            const probeController = new AbortController();
            const abortProbe = () => probeController.abort();
            signal.addEventListener('abort', abortProbe, { once: true });
            const grace = setTimeout(abortProbe, natProbeGraceMs);
            const probeSignal = probeController.signal;
            const cancelled = new Promise(resolve => probeSignal.addEventListener('abort', () => resolve(null), { once: true }));
            let probe;
            try {
                probe = await Promise.race([cancelled, (async () => {
                    const gathered = await gatherNatProbe({ signal: probeSignal });
                    if (!isCurrent() || probeSignal.aborted) return null;
                    return submitNatProbe({ ...playConfig, kind: 'player', gathered, signal: probeSignal });
                })()]);
            } catch (error) {
                if (isCurrent()) console.warn('[P2P] NAT probe failed:', error);
            } finally {
                clearTimeout(grace);
                signal.removeEventListener('abort', abortProbe);
            }
            if (!isCurrent()) return;
            startupMark('nat-probe', probe?.probeId ? '(ready)' : probeSignal.aborted ? '(timeout)' : '(unavailable)', trace);
            if (probe?.probeId) {
                if (probe.ipv4) playReportIpv4 = probe.ipv4;
                try {
                    // Only one allocation attempt: a usable edge route is already in hand.
                    decision = await requestPlayDecision(playConfig, { signal, natProbeId: probe.probeId });
                } catch (error) {
                    if (!isCurrent()) return;
                    console.warn('[P2P] allocation failed; using the initial edge route:', error);
                }
            }
        } else {
            startupMark('nat-probe', '(skipped)', trace);
        }
        if (!isCurrent()) return;
        const availability = decision.p2pAvailability;
        playbackDebugLog(`[P2P] ppcenter decision: mode=${decision.mode}` +
            `, p2pAvailable=${decision.p2pAvailable !== false}` +
            (availability ? `, publisherConnected=${availability.publisherConnected}` +
                `, slotsFree=${availability.publisherSlotsFree}/${availability.publisherSlotsMax}` : '') +
            (decision.p2p ? `, stunServer=${PLATFORM_STUN_URL}` : ' (no p2p block offered)') +
            (decision.reason ? `, reason=${decision.reason}` : '') +
            (decision.publisherNat ? `, publisherNat=${decision.publisherNat}` : '') +
            (decision.playerNat ? `, playerNat=${decision.playerNat}` : ''));
        startupMark('decision', `(mode=${decision.mode})`, trace, decisionStart);
        playOutcomeCondition = {
            reason: decision.reason,
            publisherNat: decision.publisherNat,
            playerNat: decision.playerNat,
        };
        activeEdgeNodeName = edgeNodeNameFromDecision(decision);
        startPlaybackFromDecision(decision, {
            startDirectStream: (url) => {
                // Edge-only: no immediate report - the first decoded frame
                // triggers the success report with a real costTime.
                startDirectStream(url, generation);
            },
            startP2PPlayback: (d) => startP2PPlayback(d, generation, playConfig),
        });
    } catch (error) {
        if (error.name === 'AbortError' || !isCurrent()) return;
        if (/401|403|invalid_viewer_token|viewer_token_expired/i.test(error.message || '')) {
            clearViewerTokenCache(playConfig.ppcenter, playConfig.appId, playConfig.streamName);
        }
        console.error('Play request failed:', error);
        statsContainer.innerHTML = `<div style="color: red; text-align: center;">Error: ${error.message}</div>`;
        reportPlayOutcome(playConfig, 'edge', { isOK: false, reason: error.message });
    } finally {
        if (playRequestAbortController === abortController) playRequestAbortController = null;
    }
}

// edgeStreamUrl is ppcenter's edge stream base: bare path (no codec, no
// /whep) but already carrying the txTime/txSecret signature. The codec (and
// therefore the full WHEP URL) is decided here, from the browser's own HEVC
// capability.
async function startDirectStream(edgeStreamUrl, generation) {
    statsContainer.innerHTML = '<div style="color: #00bcd4; text-align: center;">Connecting WHEP...</div>';

    const trace = startupTrace;
    startupMark('codec-wait-start', '', trace);
    const { url, codecType } = await resolveEdgeWhepUrl(edgeStreamUrl);
    if (generation !== readerGeneration) return; // superseded while awaiting codec detection
    startupMark('codec-ready', '', trace, 'codec-wait-start');
    codecPathFallback = true;
    negotiateAndConnect(generation, url, codecType, true);

    lastStats.timestamp = Date.now();
    statsInterval = setInterval(updateStats, 1000);
}

// Compact, copy-friendly trace of the P2P handshake (absorbed from p2player's
// logSignal). Per-candidate events are dropped as too chatty; the states that
// decide whether a direct connection forms are kept.
function logP2PSignal(m, expectedSessionId) {
    const idNote = m.sessionId ? ` sessionId=${m.sessionId === expectedSessionId ? 'match' : 'MISMATCH'}` : '';
    const tag = '[P2P]';
    switch (m.type) {
        // The handshake's landmarks stay at normal verbosity; the per-step
        // transport state trail and intermediate negotiation steps need ?debug=verbose.
        case 'ws-connecting': console.log(`${tag} signaling: connecting to ${m.url}`); break;
        case 'ws-open': console.log(`${tag} signaling: WebSocket open`); break;
        case 'ready': console.log(`${tag} signaling: publisher ready; creating offer`); break;
        case 'answer': console.log(`${tag} answer received (sdp ${(m.sdp || '').length}B)${idNote}`); break;
        case 'track': console.log(`${tag} media track received: ${m.kind}`); break;
        case 'error': console.log(`${tag} signaling error: ${m.reason || 'rejected'}`); break;
        case 'pc-created':
            if (playbackDebug) console.log(`${tag} RTCPeerConnection created; iceServers=${JSON.stringify(m.iceServers || [])}`);
            break;
        case 'offer-created':
            if (playbackDebug) console.log(`${tag} local offer created (sdp ${m.sdpLength}B); sent to publisher`);
            break;
        case 'remote-description-set':
            if (playbackDebug) console.log(`${tag} remote description (answer) applied`);
            break;
        case 'iceconnectionstate':
        case 'connectionstate':
        case 'signalingstate':
        case 'icegatheringstate':
            if (playbackDebug) console.log(`${tag} ${m.type}=${m.value}`);
            break;
        default: break; // local-candidate / ice are per-candidate, too chatty
    }
}

// ppcenter decides the path - there is no client-side racing. A p2p-connect
// decision means ppcenter judged this pair traversable AND the publisher has a
// free P2P slot, so playback connects P2P alone; the edge URL carried in the
// same decision is used only as a SEQUENTIAL fallback if P2P fails or never
// decodes, never in parallel.
//
// How long to wait for the publisher's answer before giving up on the P2P leg.
// Fixed (not derived from connectTimeoutMs, which bounds the ICE connect after
// an answer): the moment the offer is handed to ppcenter the publisher is
// either going to answer promptly or not at all, and a viewer staring at
// "Connecting P2P..." cares about this window, not the transport's.
const P2P_HANDSHAKE_TIMEOUT_MS = 5000;

function startP2PPlayback(decision, generation, playConfig) {
    statsContainer.innerHTML = '<div style="color: #00bcd4; text-align: center;">Connecting P2P...</div>';
    lastStats.timestamp = Date.now();
    statsInterval = setInterval(updateStats, 1000);

    // Encoded insertable streams on by default (?p2psei=0 to opt out). Some
    // Chrome builds can fire ontrack and complete ICE while the encoded
    // transform still prevents any frame from reaching the decoder (video
    // stays 2x2, framesDecoded=0 forever) - this used to mean turning the
    // transform on risked an otherwise-working P2P session hanging well past
    // the generic "no frame within grace window" fallback (graceMs below,
    // 4-6+s). p2pSeiWatchdogTrip (armed below, checked in updateStats) now
    // catches that exact signature - packets arriving, framesDecoded stuck at
    // 0 - in P2P_SEI_STALL_SECONDS and reverts to edge via the same
    // fallbackToEdge every other P2P failure uses, well before the generic
    // timer would. On a browser where the transform behaves normally this
    // never trips, and reportP2PDelay gets a real SEI-derived value instead
    // of the RTT/jitter estimate.
    const p2pSeiEnabled = new URLSearchParams(window.location.search).get('p2psei') !== '0';
    const path = createDirectP2PPlayback(decision, {
        bufferMs,
        WebSocketClass: WebSocket,
        PeerConnectionClass: RTCPeerConnection,
        maxBitrateKbps: P2P_MAX_BITRATE_KBPS,
        insertableStreams: p2pSeiEnabled,
        onVideoReceiver: p2pSeiEnabled ? (receiver) => {
            if (p2pSeiReaderAttached) return;
            p2pSeiReaderAttached = attachSeiTimestampReader(receiver, (ts) => {
                reportP2PDelay(ts, 'sei');
            }, 'h264', undefined, (fps) => {
                if (activePlaybackPath === path && path.pc) {
                    nominalFpsByPeer.set(path.pc, { fps, trackId: abrEngine.currentTrackId });
                }
            });
            if (p2pSeiReaderAttached) console.log('[SEI] abs-timestamp reader attached (P2P)');
        } : undefined,
    });
    activePlaybackPath = path;
    activePlaybackPathName = 'p2p';
    if (layerSelect) layerSelect.disabled = true;
    playbackRace = null;

    let settled = false;
    let verifyTimer = null;
    let handshakeTimer = null;

    const fallbackToEdge = (reason) => {
        if (generation !== readerGeneration || activePlaybackPath !== path ||
            (settled && !heavyLagAudio)) return;
        settled = true;
        if (verifyTimer) clearTimeout(verifyTimer);
        if (handshakeTimer) clearTimeout(handshakeTimer);
        if (statsInterval) clearInterval(statsInterval);
        fallbackHeavyLagP2P = null;
        console.warn('[P2P] direct P2P did not play, falling back to edge:', reason);
        try { path.stop('p2p_failed'); } catch { /* best-effort */ }
        activePlaybackPath = null;
        activePlaybackPathName = 'edge';
        // No report here: the edge first frame will report the success with a
        // real costTime, or negotiateAndConnect's onError reports the failure.
        startDirectStream(decision.edgeStreamUrl, generation);
    };
    fallbackHeavyLagP2P = () => fallbackToEdge('video stalled after P2P disconnected');

    // Armed only when the transform is actually attached - see
    // p2pSeiZeroDecodeStreak's declaration for why updateStats (not a closure
    // here) is what calls this.
    p2pSeiZeroDecodeStreak = 0;
    p2pSeiWatchdogTrip = p2pSeiEnabled
        ? () => fallbackToEdge(`P2P SEI transform appears to block decode (framesDecoded stuck at 0 for ${P2P_SEI_STALL_SECONDS}s while packets were arriving)`)
        : null;

    // Bound the P2P handshake itself (offer -> publisher answer -> first track).
    // onNegotiated fires as soon as the answer's remote track is applied, which
    // is well before ICE finishes, so this timer only catches "the publisher
    // never answered". On timeout fallbackToEdge() stops the path, which sends a
    // close to the publisher through ppcenter and then closes the signaling
    // WebSocket - so a publisher that accepted the offer and went silent frees
    // its slot immediately instead of the viewer waiting for the server's own
    // session TTL. The edge URL in the same decision is the sequential fallback.
    handshakeTimer = setTimeout(
        () => fallbackToEdge(`no P2P answer within ${P2P_HANDSHAKE_TIMEOUT_MS}ms; closing signaling`),
        P2P_HANDSHAKE_TIMEOUT_MS);

    path.start({
        onSignal: (message) => logP2PSignal(message, decision.p2p.sessionId),
        onNegotiated: ({ stream }) => {
            if (generation !== readerGeneration) return;
            if (handshakeTimer) {
                clearTimeout(handshakeTimer);
                handshakeTimer = null;
            }
            attachPlaybackMedia(stream);
            video.play().catch((err) => {
                if (err && err.name === 'AbortError') return;
                console.warn('[P2P] play() after srcObject failed:', err);
            });
            startupMark('p2p-negotiated');
            applyPlayoutBuffer(path.pc, bufferMs);
            statsContainer.innerHTML = '<div style="color: #00bcd4; text-align: center;">Playing via P2P</div>';
            // Report p2p only once a frame is actually presented - a
            // connected-but-never-decoding P2P must count as edge in the
            // penetration metric (same rule as the old race controller).
            if (typeof video.requestVideoFrameCallback === 'function') {
                video.requestVideoFrameCallback(() => {
                    if (settled || generation !== readerGeneration) return;
                    settled = true;
                    lastVideoPlaybackPeer = path.pc;
                    if (firstFrameAt === null) firstFrameAt = Date.now();
                    startupMark('first-frame');
                    if (verifyTimer) clearTimeout(verifyTimer);
                    reportPlayOutcome(playConfig, 'p2p');
                    reportFirstPresentedFrame('p2p');
                });
            } else {
                settled = true;
                if (firstFrameAt === null) firstFrameAt = Date.now();
                startupMark('first-frame');
                reportPlayOutcome(playConfig, 'p2p');
            }
            const graceMs = Math.max(4000, Number(decision.p2p?.connectTimeoutMs || 0) + 2000);
            if (!settled) verifyTimer = setTimeout(() => fallbackToEdge('no frame within grace window'), graceMs);
        },
        onFailed: (error) => fallbackToEdge(error),
    });
}

// Kept for rollback: the previous edge-primary + background-P2P upgrade. No
// longer wired to the play decision (see startPlaybackFromDecision).
function startRacedPlayback(decision, generation, playConfig) {
    statsContainer.innerHTML = '<div style="color: #00bcd4; text-align: center;">Connecting P2P and Edge...</div>';
    lastStats.timestamp = Date.now();
    statsInterval = setInterval(updateStats, 1000);

    const playback = createPlaybackRace(decision, {
        bufferMs,
        maxBitrateKbps: P2P_MAX_BITRATE_KBPS,
        ReaderClass: MediaMTXWebRTCReader,
        // The on-screen P2P trial is off by default: a P2P leg that cannot
        // decode blanks the viewer for p2pVerifyMs then reverts (a visible
        // flash) for no gain. P2P still connects in the background (diagnosable
        // from stats / ppobs logs); opt into the visible trial with ?p2ptrial=1
        // once P2P decode is expected to work.
        enableVisibleTrial: new URLSearchParams(window.location.search).get('p2ptrial') === '1',
        onSelected: ({ path }) => {
            if (generation !== readerGeneration) return;
            console.log(`[P2P] race selected: ${path}`);
            const selected = path === 'p2p' ? playback.p2pPath : playback.edgePath;
            activePlaybackPath = selected;
            activePlaybackPathName = path;
            if (selected.stream && video.srcObject !== selected.stream) {
                attachPlaybackMedia(selected.stream);
                // Assigning srcObject re-runs the element's load algorithm and
                // leaves it paused. `autoplay` covers the first load; a path
                // switch (edge -> P2P trial -> back to edge) is a later one, so
                // ask explicitly instead of handing the viewer a frozen frame.
                // The element is muted, so this cannot trip the autoplay policy.
                // A rapid trial->revert swaps srcObject again before this play()
                // settles, which rejects the pending promise with AbortError -
                // expected and harmless (the next swap's own play() takes over),
                // so swallow just that one and let real failures surface.
                video.play().catch((err) => {
                    if (err && err.name === 'AbortError') return;
                    console.warn('[P2P] play after path switch failed:', err);
                });
            }
            // The visible element is now this stream's consumer, so the
            // private sink the path used to get itself decoded during the
            // race can go - otherwise the same stream decodes twice. See
            // createDecodeSink in playback-paths.mjs.
            selected.releaseDecodeSink?.();
            // The path already applied the buffer on its own track event;
            // this call only reports which API took it now that a winner
            // exists.
            applyPlayoutBuffer(selected.pc, bufferMs);
            // ABR layer control only exists on the Edge leg: the first-phase
            // P2P link carries a single video layer (PLY-009).
            if (path === 'edge' && selected.sessionId) {
                initControlClient(decision.edgeStreamUrl, selected.sessionId);
            } else {
                layerSelect.disabled = true;
            }
            statsContainer.innerHTML =
                `<div style="color: #00bcd4; text-align: center;">Playing via ${path.toUpperCase()}</div>`;
        },
        onFailed: (error) => {
            if (generation !== readerGeneration) return;
            console.error('Playback race failed:', error);
            statsContainer.innerHTML = `<div style="color: red; text-align: center;">Error: ${error.message}</div>`;
        },
        // console.log, not console.debug: Chrome files console.debug under
        // the Verbose level, which its console hides by default - so every
        // race event (race_started / path_first_frame / path_failed /
        // path_timeout / race_failed) was being emitted but was invisible
        // in practice, including while debugging this path in production on
        // 2026-09-22. These are the only window into why a race picked what
        // it picked; they need to be visible by default, and tagged [P2P]
        // like the other P2P-lifecycle logs here.
        onTelemetry: (event) => {
            console.log('[P2P] race event:', JSON.stringify(event));
            // Count the true outcome once the controller settles: P2P only if
            // it actually committed to the P2P leg; edge if it gave up on P2P
            // or reverted. reportPlayOutcome is guarded to fire once per play.
            if (event.event === 'p2p_committed') reportPlayOutcome(playConfig, 'p2p');
            else if (event.event === 'p2p_give_up' || event.event === 'p2p_reverted' ||
                     event.event === 'p2p_trial_suppressed') reportPlayOutcome(playConfig, 'edge');
        },
    });
    playbackRace = playback.controller;
    playbackRace.start();
}

function initControlClient(whepUrl, sessionId) {
    // The client owns reconnects for this WHEP session, including when a P2P
    // trial re-selects the same edge leg.
    if (controlClient?.sessionId === sessionId) return;
    const reuseControl = !!(controlClient &&
        typeof controlClient.canReuseFor === 'function' &&
        controlClient.canReuseFor(whepUrl));
    if (!reuseControl) {
        // New WHEP session (including a reconnect after the link dropped): the
        // previous session's active layer / pending switch no longer apply.
        // An ICE transport renegotiation is the same ABR session, though: its
        // control socket is reused and resetting the warmup clock here made a
        // restored upgrade trial roll back on the first post-warmup sample.
        pendingAbrTelemetry = null;
        if (abrEngine && typeof abrEngine.beginSession === 'function') {
            abrEngine.beginSession();
        }
    }
    const trace = startupTrace;
    const callbacks = {
		onMediaState: updateMediaState,
        onConnected: () => {
            startupMark('control-ws-connected', '', trace, 'control-ws-start');
            wsStatusDot.classList.remove('ws-disconnected');
            wsStatusDot.classList.add('ws-connected');
            layerSelect.disabled = false;
            layerSelect.innerHTML = '<option value="-1">Loading...</option>';
        },
        onDisconnected: () => {
            wsStatusDot.classList.remove('ws-connected');
            wsStatusDot.classList.add('ws-disconnected');
            layerSelect.disabled = true;
        },
        onTracksInfo: (tracks, activeId) => {
            startupMark('control-tracks-ready', '', trace, 'control-ws-start');
            playbackDebugLog("[UI] Received Tracks Info:", tracks);
            
            // [Key fix] Pass the real video width to the ABR engine to detect the actual initial layer
            const currentVideoWidth = video.videoWidth || 0;
            abrEngine.setTracks(tracks, activeId, currentVideoWidth);
            // Remember the layer this (possibly brand-new) session is actually
            // showing BEFORE the temporary audio-only override below. After a
            // reconnect, the old session's lastVideoTrackId (e.g. 360p) is
            // stale; MEDIA_STATE's paused->resumed transition restores that
            // value, which left ABR stuck on the wrong layer and prevented the
            // new 720p session from ever downgrading again.
            if (abrEngine.videoTrackIds.includes(abrEngine.currentTrackId)) {
                lastVideoTrackId = abrEngine.currentTrackId;
            }
            if (videoPaused && abrEngine.audioTrackId !== null) {
                abrEngine.currentTrackId = abrEngine.audioTrackId;
            }
            
            if (!layerSelect.disabled){
                updateLayerSelectUI(tracks, activeId);
            }
            const transportSwitch = reader?.pendingLayerAfterTransportSwitch;
            if (heavyLagAudio) {
                syncHeavyLagAudio();
            } else if (transportSwitch) {
                const { trackId, reason, decision, trial, backoffUntil, backoffMs } = transportSwitch;
                reader.pendingLayerAfterTransportSwitch = null;
                initialHeightApplied = true;
                abrEngine.upgradeBackoffUntil = backoffUntil;
                abrEngine.upgradeBackoffMs = backoffMs;
                if (abrEngine.videoTrackIds.includes(trackId) || trackId === abrEngine.audioTrackId) {
                    abrEngine.upgradeTrial = trial && {
                        ...trial, confirmedAt: activeId === trackId ? performance.now() : null,
                    };
                    if (trial && activeId === trackId &&
                        trackShortSide(abrEngine.trackRegistry[trackId]) > 0 &&
                        trackShortSide(abrEngine.trackRegistry[trackId]) !== Math.min(video.videoWidth, video.videoHeight)) {
                        const { width, height } = abrEngine.trackRegistry[trackId];
                        pendingLayerRender = { width, height, since: performance.now() };
                    }
                    if (activeId !== trackId && reason === ABR_REASON_AUTO_BANDWIDTH) {
                        abrEngine.pendingTrackId = trackId;
                        abrEngine.pendingSince = performance.now();
                    }
                    if (trackId === abrEngine.audioTrackId || activeId !== trackId || videoPaused) {
                        switchMediaTrack(trackId, reason, decision, true);
                    }
                }
            } else if (pendingQualityTarget !== null) {
                const queued = pendingQualityTarget;
                pendingQualityTarget = null;
                apiSwitchQuality(queued);
            } else {
                maybeApplyInitialHeight(whepUrl);
            }
            // The edge can start on a different rung than requested (for
            // example on a stream whose highest layer is 360p).
            if (!transportSwitch && !videoPaused &&
                abrEngine.pendingTrackId === null && applyQualityIceTransport(activeId)) {
                initialHeightApplied = true;
            } else if (reader?.conf.platform && activePlaybackPath === reader &&
                abrEngine.pendingTrackId === null && !videoPaused) {
                const height = trackShortSide(abrEngine.trackRegistry[activeId]);
                if (iceTransportForLayerHeight(height) === reader.layerIcePreference) {
                    reader.conf.url = withInitialHeight(reader.conf.url, height);
                }
            }
            if (typeof window !== 'undefined' && typeof window.pplayer?.onTracksInfo === 'function') {
                try { window.pplayer.onTracksInfo(tracks, activeId); } catch (e) {
                    console.warn('[pplayer] onTracksInfo callback failed:', e);
                }
            }
        },
        onObsTimestamp: (data) => {
            // Fallback path (see comment above lastP2PDelayMs) - only used
            // when SEI reading isn't available. mmx extracts and broadcasts
            // one timestamp per path regardless of which simulcast layer
            // produced it (see obs-timestamp.mjs) - every layer encodes the
            // same source frame at essentially the same wall-clock time, so
            // this is accurate enough without per-layer rid matching.
            if (!isValidObsTimestampMessage(data)) return;
            reportP2PDelay(data.timestamp, 'relay');
        },
        onABRMode: (auto) => {
            // Preserve a local manual pick when the control socket reconnects.
            abrEngine.notifyAutoMode(auto);
            if (!layerSelect.disabled) {
                updateLayerSelectUI(controlClient ? controlClient.tracks : [], abrEngine.currentTrackId);
            }
            updateActionButtonsState();
        },
        onAbrRecommend: (trackId) => {
            // Server-side ABR is disabled: ppmmx no longer runs its
            // runABRControl loop, so layer decisions and execution belong to
            // this client's ABREngine (see updateStats / abr-engine.mjs).
            // Ignore a stale recommendation rather than risk it overriding a
            // local decision, a manual pick, or an audio-only pause.
            console.log(`[ABR] Ignoring server ABR_RECOMMEND (${trackId}); client-side ABR is authoritative`);
        },
        onLayerSwitched: (id) => {
            console.log("[UI] Received Track switch:", id);

            const currentTrack = abrEngine.trackRegistry[id];
            if (heavyLagAudio) {
                if (currentTrack?.type === 'video') lastVideoTrackId = id;
                return;
            }
            const wasAudioOnly = previousTrackType === 'audio';
            const isNowVideo = currentTrack && currentTrack.type === 'video';
            
            if (wasAudioOnly && isNowVideo) {
                console.log('[Main] Resuming from audio-only to video - forcing video play');
                handleVideoResume();
                resumeVideoFromAudioOnly();
            }
            
            const from = abrEngine.currentTrackId;
            previousTrackType = currentTrack ? currentTrack.type : null;
            abrEngine.notifyLayerSwitched(id);
            completeAbrTelemetry(id);

            // An Edge-imposed layer change bypasses switchMediaTrack().
            // Bind ICE to the layer the server actually applied as well.
            if (isNowVideo && !videoPaused && applyQualityIceTransport(id)) {
                if (abrEngine.upgradeTrial?.rejected) abrEngine.backOffUpgrade(performance.now());
                reader.pendingLayerAfterTransportSwitch = {
                    trackId: id, reason: ABR_REASON_AUTO_BANDWIDTH, decision: null,
                    trial: abrEngine.upgradeTrial, backoffUntil: abrEngine.upgradeBackoffUntil,
                    backoffMs: abrEngine.upgradeBackoffMs,
                };
                return;
            }
            
            // Pause video on audio-only to save bandwidth
            if (id === abrEngine.audioTrackId) {
                if (!wasAudioOnly && from !== id) emitTelemetry('audio_only', { reason: 'layer_switch', from });
                pendingLayerRender = null;
                restoreLayerRenderBuffer();
                pauseVideoForAudioOnly();
            } else if (isNowVideo) {
                const height = trackShortSide(currentTrack);
                if (reader?.conf.platform && activePlaybackPath === reader &&
                    iceTransportForLayerHeight(height) === reader.layerIcePreference) {
                    reader.conf.url = withInitialHeight(reader.conf.url, height);
                }
                // Measure how long the media switch itself takes, and nudge the
                // jitter buffer so the new keyframe is not stuck behind the old
                // layer's late frames.
                lastLayerSwitchAt = performance.now();
                // The new layer gets its own zero-FPS window; the old layer's
                // stall must not immediately restart the stream after a switch.
                stallWatchdog.resetStreak();
                const targetW = Number(currentTrack && currentTrack.width) || 0;
                const targetH = Number(currentTrack && currentTrack.height) || 0;
                if (targetW > 0 && targetH > 0 &&
                    (video.videoWidth !== targetW || video.videoHeight !== targetH)) {
                    pendingLayerRender = {
                        width: targetW,
                        height: targetH,
                        since: performance.now(),
                    };
                } else {
                    pendingLayerRender = null;
                    restoreLayerRenderBuffer();
                }
                forceLayerRender(id);
            }
            
            if (!abrEngine.isAutoMode && !layerSelect.disabled) {
                layerSelect.value = id;
            }
        }
    };
    if (reuseControl) {
        startupMark('control-ws-attach', '', trace, 'pc-connected');
        controlClient.rebind(whepUrl, sessionId, callbacks);
        return;
    }
    if (controlClient) {
        controlClient.close();
        controlClient = null;
    }
    startupMark('control-ws-start', '', trace, 'pc-connected');
    controlClient = new MMXControlClient(whepUrl, sessionId, callbacks);
}

// ✅ NEW: Handle video resume after audio-only mode
function handleVideoResume() {
    if (!video || !video.srcObject) {
        console.warn('[Main] Cannot resume video - no video element or stream');
        return;
    }
    
    // Strategy 1: Ensure video is not paused
    if (video.paused) {
        console.log('[Main] Video is paused, attempting to play...');
        video.play().catch(err => {
            console.warn('[Main] Auto-play failed:', err);
        });
    }
    
    // Strategy 2: Force a small seek to trigger rendering
    // This helps in cases where the video element is "stuck"
    setTimeout(() => {
        if (video.readyState >= 2) { // HAVE_CURRENT_DATA or better
            const currentTime = video.currentTime;
            if (currentTime > 0.01) {
                video.currentTime = currentTime - 0.01;
                console.log('[Main] Applied micro-seek to trigger video rendering');
            }
        }
    }, 100);
    
    // Strategy 3: Force video element refresh
    // Some browsers need this to properly resume video rendering
    setTimeout(() => {
        if (video.paused && video.srcObject) {
            console.log('[Main] Video still paused after 500ms, forcing play');
            video.play().catch(err => {
                console.warn('[Main] Delayed auto-play failed:', err);
            });
        }
    }, 500);
}

// Audio-only mode keeps the Opus track and pauses video. Capture the current
// frame into an overlay before the video element is paused/reset so the player
// area shows the last picture while audio continues.
function ensureAudioOnlyCover() {
    if (audioOnlyCover && audioOnlyCover.isConnected) return audioOnlyCover;
    const parent = video && video.parentNode;
    if (!parent) return null;
    const cover = document.createElement('img');
    cover.className = 'pplayer-sdk-audio-cover';
    cover.alt = '';
    cover.style.cssText = [
        'position:absolute', 'inset:0', 'width:100%', 'height:100%',
        'object-fit:contain', 'background:#000', 'display:none',
        'pointer-events:none', 'z-index:1',
    ].join(';');
    parent.appendChild(cover);
    audioOnlyCover = cover;
    return cover;
}

function captureAudioOnlyCover() {
    const cover = ensureAudioOnlyCover();
    if (!cover) return;
    if (video && video.videoWidth > 0 && video.videoHeight > 0) {
        try {
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
            cover.src = canvas.toDataURL('image/jpeg', 0.85);
        } catch (e) {
            console.warn('[AudioOnly] snapshot capture failed:', e && e.message ? e.message : e);
        }
    }
    cover.style.display = 'block';
    console.log('[AudioOnly] cover shown');
}

function hideAudioOnlyCover() {
    if (audioOnlyCover) audioOnlyCover.style.display = 'none';
}

function clearAudioOnlyCover() {
    if (audioOnlyCover) {
        audioOnlyCover.remove();
        audioOnlyCover = null;
    }
}

function pauseVideoForAudioOnly() {
    captureAudioOnlyCover();
    if (video && !video.paused) {
        console.log('[Main] Pausing video for audio-only mode');
        pauseVideoIntentionally();
    }
}

function resumeVideoFromAudioOnly() {
    hideAudioOnlyCover();
    if (video && video.paused && video.srcObject) {
        console.log('[Main] Resuming video from audio-only mode');
        video.play().catch(err => console.warn('[Main] Video resume failed:', err));
    }
}

// A layer switch only becomes visible when the browser decodes the target
// layer's keyframe. On a saturated link the receiver's jitter buffer can still
// be holding the old layer's late frames, so the new keyframe waits behind
// them (the log shows LAYER_SWITCHED immediately but Resolution Changed tens
// of seconds later). Drop the playout target to 0 for a short window so those
// late frames are discarded and the new keyframe is rendered as soon as it
// arrives, then restore the configured buffer.
let layerSwitchNudgeTimer = null;
let layerSwitchNudgePC = null;

function restoreLayerRenderBuffer() {
    if (layerSwitchNudgeTimer) {
        clearTimeout(layerSwitchNudgeTimer);
        layerSwitchNudgeTimer = null;
    }
    const pc = layerSwitchNudgePC;
    layerSwitchNudgePC = null;
    if (!pc) return;
    try { applyPlayoutBuffer(pc, bufferMs); } catch (e) { /* pc may be closing */ }
}

function forceLayerRender(trackId) {
    const pc = (activePlaybackPath && activePlaybackPath.pc) || (reader && reader.pc);
    if (!pc || typeof pc.getReceivers !== 'function') return;
    const track = abrEngine.trackRegistry[trackId];
    const targetW = Number(track && track.width) || 0;
    const targetH = Number(track && track.height) || 0;
    if (!targetW || !targetH) return;
    if (video.videoWidth === targetW && video.videoHeight === targetH) return;

    let applied = false;
    for (const receiver of pc.getReceivers()) {
        // Audio-only receivers keep their buffer; this is about the video
        // layer's late frames.
        if (!receiver || !receiver.track || receiver.track.kind !== 'video') continue;
        try {
            if ('jitterBufferTarget' in receiver) {
                receiver.jitterBufferTarget = 0;
                applied = true;
            } else if ('playoutDelayHint' in receiver) {
                receiver.playoutDelayHint = 0;
                applied = true;
            }
        } catch (e) { /* browser may reject the write; ignore */ }
    }
    if (!applied) return;

    console.log(`[ABR] Layer switch nudge: playout buffer -> 0 for ` +
        `${targetW}x${targetH} (was ${video.videoWidth}x${video.videoHeight})`);
    if (layerSwitchNudgeTimer) clearTimeout(layerSwitchNudgeTimer);
    layerSwitchNudgePC = pc;
    // Keep the late old-layer frames discarded until the new layer actually
    // renders (resize handler), not just for a fixed 3s: the log shows switches
    // that took tens of seconds, long after a short nudge expired.
    layerSwitchNudgeTimer = setTimeout(restoreLayerRenderBuffer, LAYER_RENDER_TIMEOUT_MS);
}

function updateLayerSelectUI(tracks, activeId) {
    layerSelect.innerHTML = '';
    
    const autoOption = document.createElement('option');
    autoOption.value = 'auto';
    autoOption.text = 'Auto (ABR)';
    layerSelect.appendChild(autoOption);

    const videos = tracks.filter(t => t.type === 'video');
    // UI display: highest bitrate first
    videos.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

    videos.forEach(t => {
        const option = document.createElement('option');
        option.value = t.id;
        let label = t.label || `Video ${t.id}`;
        option.text = label;
        layerSelect.appendChild(option);
    });

    const audios = tracks.filter(t => t.type === 'audio');
    if (audios.length > 0) {
        const audioT = audios[0];
        const option = document.createElement('option');
        option.value = audioT.id;
        option.text = `Audio Opus`;
        option.style.fontWeight = 'bold';
        option.style.color = '#ff9800'; 
        layerSelect.appendChild(option);
    }

    // Restore the selection that was showing before the rebuild. mmx resends
    // TRACKS_INFO whenever track metadata changes - notably once it parses
    // each layer's real SPS and replaces the placeholder dimensions/labels
    // (SetTrackDimensions -> onTracksChanged in track_selector.go). That
    // arrives a second or two after playback starts, i.e. right after a user
    // has picked a quality, and rebuilding the <select> unconditionally reset
    // it to "Auto (ABR)": the manual choice appeared to be ignored even
    // though the layer switch itself had gone through.
    //
    // In manual mode the user's pick wins over whatever the server reports as
    // active (a switch may still be in flight). Only auto mode follows the
    // server.
    if (!abrEngine.isAutoMode) {
        // selectedTrackId() prefers a pending manual pick over the layer
        // that's currently playing, so a switch still in flight keeps showing
        // what the user asked for.
        const selected = abrEngine.selectedTrackId();
        const desired = (selected !== null && selected !== undefined) ? selected : activeId;
        // Fall back to auto only if that track no longer exists (e.g. the
        // publisher dropped a simulcast layer), otherwise the select would
        // silently show a value it doesn't have an option for.
        if (desired !== undefined && desired !== null &&
            tracks.some(t => String(t.id) === String(desired))) {
            layerSelect.value = desired;
        } else {
            layerSelect.value = 'auto';
        }
    } else {
        layerSelect.value = 'auto';
    }
}

function stopStream() {
    cancelLifecycleProbe();
    setPlaybackBlocked(false);
    lastDecodedVideoAt = 0;
    stopStartupMediaStats(startupTrace);
    if (firstFrameCallbackId !== null) video.cancelVideoFrameCallback?.(firstFrameCallbackId);
    firstFrameCallbackId = null;
    const transportRace = edgeTransportRace;
    transportRace?.cancel();
    closeWarmSession();
    // Close the online viewer session before tearing down the connection, so
    // the console list updates immediately instead of after the heartbeat
    // window. Uses the config captured when the session opened.
    stopPlaySession('client_stopped');
    if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
    }
    if (playRequestAbortController) {
        playRequestAbortController.abort();
        playRequestAbortController = null;
    }
    if (timeSync) {
        timeSync.stop();
        timeSync = null;
    }
    if (controlClient) {
        controlClient.close();
        controlClient = null;
    }
    // A race owns both of its legs, including the reader inside the Edge
    // leg, so stopping it must not be followed by closing that reader again.
    const race = playbackRace;
    playbackRace = null;
    if (race) {
        race.stop();
    } else if (reader && !transportRace) {
        reader.close();
    }
    reader = null;
    activePlaybackPath = null;
    activePlaybackPathName = 'edge';
    activeEdgeNodeName = '';
    if (statsInterval) {
        clearInterval(statsInterval);
        statsInterval = null;
    }
    video.srcObject = null;
    if (heavyLagAudio) videoPaused = false;
    heavyLagAudio = null;
    lastVideoPlaybackPeer = null;
    fallbackHeavyLagP2P = null;
    videoFreezeSince = null;
    clearHeavyLagTimer();
    clearAudioOnlyCover();
    pendingLayerRender = null;
    restoreLayerRenderBuffer();
    catchUpController.reset();
    stallWatchdog.reset();
    lagTracker.reset();
    statsContainer.innerHTML = '<div style="color: #888; text-align: center;">Stopped</div>';
    
    wsStatusDot.classList.remove('ws-connected');
    wsStatusDot.classList.remove('ws-disconnected');
    layerSelect.disabled = true;
    layerSelect.innerHTML = '<option value="-1">Auto</option>';
    
    abrEngine.setAutoMode(true);
    abrEngine.reset();
    previousTrackType = null;
    updateActionButtonsState();
}

function decoderStatus(report) {
    const implementation = report.decoderImplementation || '';
    // A fallback name can also contain the name of the original GPU decoder.
    const activeName = implementation.split(/\s*\(fallback from:/i)[0];
    let mode = 'unknown';
    if (/FFmpeg|dav1d|libvpx|VpxVideoDecoder|OpenH264|libaom|AomVideoDecoder|libgav1/i.test(activeName)) {
        mode = 'software';
    } else if (/D3D11VideoDecoder|D3D12VideoDecoder|VaapiVideoDecoder|V4L2VideoDecoder|VideoToolboxVideoDecoder/i.test(activeName)) {
        mode = 'hardware';
    }
    return `mode=${mode} implementation=${JSON.stringify(implementation || 'unavailable')} powerEfficient=${report.powerEfficientDecoder ?? 'unavailable'}`;
}

function decodeDiagnosticDetails(report, previous, decodedFrames) {
    const delta = (key) => {
        const difference = report?.[key] - previous?.[key];
        return Number.isFinite(difference) && difference >= 0 ? difference : null;
    };
    const perFrameMs = (seconds, frames) => seconds !== null && frames > 0
        ? (seconds * 1000 / frames).toFixed(1) : '-';
    const emitted = delta('jitterBufferEmittedCount');
    return ' dropped=' + (delta('framesDropped') ?? '-') +
        ' jitterOut=' + (emitted ?? '-') +
        ' jitterDelayMs=' + perFrameMs(delta('jitterBufferDelay'), emitted) +
        ' jitterTargetMs=' + perFrameMs(delta('jitterBufferTargetDelay'), emitted) +
        ' jitterMinMs=' + perFrameMs(delta('jitterBufferMinimumDelay'), emitted) +
        ' decodeMsPerFrame=' + perFrameMs(delta('totalDecodeTime'), decodedFrames) +
        ' decoder=' + (report?.decoderImplementation || '-') +
        ' powerEfficient=' + (report?.powerEfficientDecoder ?? '-');
}

async function updateStats() {
    // In raced mode the winning leg owns the PeerConnection; in direct mode
    // it's the reader. activePlaybackPath covers both once media is flowing.
    ensurePlaybackNotPaused();
    const pc = playbackPeer();
    if (pc?.connectionState !== 'connected' && pc?.connectionState !== 'checking') {
        if (heavyLagAudio) {
            heavyLagAudio.useLowest = true;
            heavyLagAudio.pauseSent = false;
            heavyLagAudio.lowest = undefined;
            if (activePlaybackPathName === 'p2p') fallbackHeavyLagP2P?.();
        }
        checkVideoFreeze(true, autoAbrHandlesStalls());
        return;
    }
    try {
        if (heavyLagAudio) {
            if (currentMediaStream) attachPlaybackMedia(currentMediaStream);
            syncHeavyLagAudio();
        }
        // Cheap, and the transceivers can change (renegotiation, a track
        // arriving late), so refresh rather than reading once at connect.
        negotiatedCodecs = readNegotiatedCodecs(pc);

        const visibilityRevision = playbackVisibilityRevision;
        const generation = readerGeneration;
        const stats = await pc.getStats();
        if (generation !== readerGeneration || pc !== playbackPeer() ||
            visibilityRevision !== playbackVisibilityRevision) return;
        const now = Date.now();
        const deltaTime = (now - lastStats.timestamp) / 1000;
        if (deltaTime <= 0) return;
        const sameVisibilityInterval = lastStats.visibilityRevision === visibilityRevision;

        let videoStats = null;
        let audioStats = null;
        let networkStats = null;
        // [Added] Used to look up codec names
        const codecs = new Map();

        // Candidate pairs: a browser keeps every pair that ever reached
        // "succeeded" - e.g. the UDP media path plus a backup TCP/IPv6 one -
        // and only the pair the transport actually selected carries media.
        // Resolve it exactly like the connect-time fallback does
        // (selectedCandidatePairOf) so both read the same pair.
        stats.forEach(report => {
            if (report.type === 'inbound-rtp' && report.kind === 'video') videoStats = report;
            if (report.type === 'inbound-rtp' && report.kind === 'audio') audioStats = report;
            // [Added] Collect codec information
            // Only present once media has flowed on that track; see
            // negotiatedCodecs above for why that isn't enough on its own.
            if (report.type === 'codec') {
                codecs.set(report.id, report.mimeType); // e.g. "video/H264"
            }
        });

        const { pair, byId } = selectedCandidatePairOf(stats);
        networkStats = pair;
        const iceProtocol = pair?.state === 'succeeded' ? candidatePairProtocol(pair, byId) : null;

        // --- Compute live metrics ---
        let videoKbps = 0;
        let audioKbps = 0;
        let fps = 0;
        const trackId = abrEngine.currentTrackId;
        const nominal = nominalVideoRate(pc, trackId);
        const sourceFps = nominal.fps;
        let arrivalFps = null;
        let decodedFrames = null;
        let receivedFrames = null;
        let videoSampleSeconds = null;
        let currentPacketLoss = 0;

        let videoLoss = 0;
        let audioLoss = 0;
        // Per-tick video loss rate for ABR, not the cumulative session total:
        // a transient spike must decay instead of keeping ABR downgraded.
        let videoLossPct = 0;
        let audioLossPct = 0;
        let abrFps = null;
        const sameVideoReport = videoStats && lastStats.videoReportId === videoStats.id &&
            lastStats.videoPC === pc;
        const hasVideoSample = sameVideoReport && deltaTime <= 3 &&
            videoStats.bytesReceived >= lastStats.videoBytes &&
            (videoStats.packetsReceived || 0) >= lastStats.videoPacketsReceived;

        const previousVideoReport = lastStats.videoDecodeReport;
        lastStats.videoDecodeReport = videoStats;
        if (!sameVideoReport) lastStats.videoDecoderStatus = null;
        let frameSampleStatus = !videoStats ? 'no_report' : !sameVideoReport ? 'new_report' :
            !sameVisibilityInterval ? 'visibility_boundary' :
            lastStats.videoTrackId !== trackId ? 'layer_changed' : 'invalid_interval';
        if (videoStats) {
            if (videoStats.framesDecoded > 0) {
                const status = decoderStatus(videoStats);
                if (status !== lastStats.videoDecoderStatus) {
                    const codec = codecs.get(videoStats.codecId) || negotiatedCodecs.video || 'unknown';
                    console.log(`[PP-Decoder] track=${trackId} codec=${codec} ${status}`);
                    lastStats.videoDecoderStatus = status;
                }
            }
            videoKbps = ((videoStats.bytesReceived - lastStats.videoBytes) * 8 / deltaTime / 1000);
            fps = videoStats.framesPerSecond || 0;
            // Frame counters and elapsed time must come from the same RTP reports.
            // A browser FPS snapshot has no matching frame count for this interval.
            const reportSeconds = (videoStats.timestamp - lastStats.videoTimestamp) / 1000;
            if (frameSampleStatus === 'invalid_interval' && hasVideoSample &&
                reportSeconds > 0 && reportSeconds <= 3) {
                videoSampleSeconds = reportSeconds;
                const received = videoStats.framesReceived - lastStats.videoFramesReceived;
                const decoded = videoStats.framesDecoded - lastStats.videoFramesDecoded;
                if (Number.isFinite(received) && received >= 0) {
                    receivedFrames = received;
                    arrivalFps = received / reportSeconds;
                }
                if (Number.isFinite(decoded) && decoded >= 0) {
                    decodedFrames = decoded;
                    abrFps = decoded / reportSeconds;
                    frameSampleStatus = 'ok';
                } else {
                    frameSampleStatus = 'decode_counter_unavailable';
                    if (fps > 0) abrFps = fps;
                }
            }
            const decodedAdvanced = Number.isFinite(videoStats.framesDecoded) &&
                videoStats.framesDecoded > 0 &&
                (lastStats.videoPC !== pc ||
                 lastStats.videoReportId !== videoStats.id ||
                 !Number.isFinite(lastStats.videoFramesDecoded) ||
                 videoStats.framesDecoded > lastStats.videoFramesDecoded);
            if (decodedAdvanced) lastDecodedVideoAt = Date.now();
            lastStats.videoTimestamp = videoStats.timestamp;
            lastStats.videoTrackId = trackId;
            lastStats.videoReportId = videoStats.id;
            lastStats.videoPC = pc;
            lastStats.videoFramesReceived = videoStats.framesReceived;
            lastStats.videoFramesDecoded = videoStats.framesDecoded;
            const vLoss = (videoStats.packetsLost || 0) - (lastStats.videoPacketsLost || 0);
            const vRecv = (videoStats.packetsReceived || 0) - (lastStats.videoPacketsReceived || 0);
            // packetsLost can go backwards (a retransmit filling a gap the
            // browser had already counted), and both counters reset on the
            // internal WHEP reconnect - clamp instead of feeding a negative
            // delta into the totals.
            if (vLoss > 0) { videoLoss = vLoss; currentPacketLoss += vLoss; }
            if (vRecv > 0) lossTotals.videoRecv += vRecv;
            lossTotals.videoLost += videoLoss;
            if (hasVideoSample && vRecv + videoLoss >= 20) {
                videoLossPct = (videoLoss / (vRecv + videoLoss)) * 100;
            }
            lastStats.videoBytes = videoStats.bytesReceived;
            lastStats.videoPacketsLost = videoStats.packetsLost || 0;
            lastStats.videoPacketsReceived = videoStats.packetsReceived || 0;

            // See p2pSeiWatchdogTrip's declaration: packets arriving (vRecv,
            // this tick's delta - cumulative packetsReceived alone would stay
            // "true" forever after the first packet, including after a real
            // stall unrelated to this) but framesDecoded cumulatively still
            // zero, for P2P_SEI_STALL_SECONDS straight ticks, is exactly the
            // "transform is holding every frame" signature - a real decode
            // stall after frames were already flowing is the unrelated
            // generic StallWatchdog's job (gated on firstFrameDecoded).
            if (p2pSeiWatchdogTrip) {
                if (vRecv > 0 && (videoStats.framesDecoded || 0) === 0) {
                    p2pSeiZeroDecodeStreak++;
                    if (p2pSeiZeroDecodeStreak >= P2P_SEI_STALL_SECONDS) {
                        const trip = p2pSeiWatchdogTrip;
                        p2pSeiWatchdogTrip = null; // one-shot - never retried this session
                        p2pSeiZeroDecodeStreak = 0;
                        trip();
                    }
                } else {
                    p2pSeiZeroDecodeStreak = 0;
                    if ((videoStats.framesDecoded || 0) > 0) p2pSeiWatchdogTrip = null; // real decode started; nothing left to watch for
                }
            }
        }

        // TEMPORARY (2026-09-30): P2P decode diagnosis - remove once the P2P
        // "connects but no frame" regression is understood. 1Hz (updateStats'
        // cadence), only while the P2P leg is the active path, and only with
        // ?debug=verbose since it otherwise spams one line per second.
        if (playbackDebug && activePlaybackPathName === 'p2p' && videoStats) {
            console.log(`[P2P-Stats] recv=${videoStats.packetsReceived || 0} bytes=${videoStats.bytesReceived || 0} framesReceived=${videoStats.framesReceived || 0} framesDecoded=${videoStats.framesDecoded || 0} fps=${videoStats.framesPerSecond || 0} lost=${videoStats.packetsLost || 0} nack=${videoStats.nackCount || 0}`);
        }

        const hasAudioSample = audioStats && lastStats.audioReportId === audioStats.id &&
            lastStats.audioPC === pc && deltaTime <= 3 && audioStats.bytesReceived >= lastStats.audioBytes;
        if (audioStats) {
            lastStats.audioReportId = audioStats.id;
            lastStats.audioPC = pc;
            audioKbps = ((audioStats.bytesReceived - lastStats.audioBytes) * 8 / deltaTime / 1000);
            const aLoss = (audioStats.packetsLost || 0) - (lastStats.audioPacketsLost || 0);
            const aRecv = (audioStats.packetsReceived || 0) - (lastStats.audioPacketsReceived || 0);
            if (aLoss > 0) { audioLoss = aLoss; currentPacketLoss += aLoss; }
            if (aRecv > 0) lossTotals.audioRecv += aRecv;
            lossTotals.audioLost += audioLoss;
            // Per-tick audio loss for audio-only ABR recovery, same decay rule
            // as videoLossPct: a past spike must not keep recovery blocked.
            if (aRecv + audioLoss >= 20) {
                audioLossPct = (audioLoss / (aRecv + audioLoss)) * 100;
            }
            lastStats.audioBytes = audioStats.bytesReceived;
            lastStats.audioPacketsLost = audioStats.packetsLost || 0;
            lastStats.audioPacketsReceived = audioStats.packetsReceived || 0;
        }

        // Auto audio-only has no video for StallWatchdog to watch. If Opus
        // also stops arriving, the whole session is stuck, not just the video
        // layer, so use the same full-restart recovery.
        const autoAudioOnly = abrEngine.isAutoMode && abrEngine.audioOnlyAuto &&
            abrEngine.currentTrackId === abrEngine.audioTrackId;
        if (autoAudioOnly && !heavyLagAudio) {
            if (audioKbps > 0) {
                audioOnlyZeroKbpsTicks = 0;
            } else if (++audioOnlyZeroKbpsTicks >= 8) {
                audioOnlyZeroKbpsTicks = 0;
                console.warn('[Watchdog] Audio-only stream has no audio data - restarting');
                showToast('Stream stalled, reconnecting...');
                startStream(lastStartManual);
                return;
            }
        } else {
            audioOnlyZeroKbpsTicks = 0;
        }

        lastStats.visibilityRevision = visibilityRevision;
        lastStats.timestamp = now;
        // Use the same decoded-frame average in Stats and ABR. The per-tick
        // decoded count remains separate for fast stall and downgrade checks.
        let averageDecodedFps = null;
        if (decodedFrames !== null && !document.hidden && !videoPaused && !video.paused) {
            averageDecodedFps = decodedFpsAverager.add(abrFps, videoSampleSeconds);
        } else {
            decodedFpsAverager.reset();
        }

        // Video is expected to actually be decoding right now only when
        // it's not deliberately paused and the ABR engine isn't parked on
        // its audio-only track - both of those legitimately read fps=0
        // without being a stall.
        const isVideoActive = !videoPaused && !document.hidden &&
            !(abrEngine && abrEngine.currentTrackId === abrEngine.audioTrackId);
        // Until the selected layer's dimensions are actually rendered, this is
        // a switch in progress, not a decode stall. A server ack plus a slow
        // keyframe must not become another downgrade/audio-only decision.
        const renderNow = performance.now();
        if (pendingLayerRender &&
            renderNow - pendingLayerRender.since >= LAYER_RENDER_TIMEOUT_MS) {
            pendingLayerRender = null;
            restoreLayerRenderBuffer();
        }
        const layerSwitchRendering = pendingLayerRender !== null;
        const videoActiveForAbr = isVideoActive && !layerSwitchRendering;
        const lowFpsStallStarted = firstFrameDecoded && videoActiveForAbr && trackLowFpsStall(averageDecodedFps);
        const freezeDelta = Number.isFinite(videoSampleSeconds) ?
            videoStats.totalFreezesDuration - previousVideoReport?.totalFreezesDuration : NaN;
        const frozen = abrFps === 0 || freezeDelta >= 0.8 * videoSampleSeconds ||
            lagTracker.stalledSince !== null || pc.connectionState !== 'connected';
        checkVideoFreeze(frozen, autoAbrHandlesStalls());
        // The stall watchdog only starts after the first video frame has been
        // decoded. The edge-primary model selects edge on WHEP connection,
        // before any frame arrives, so fps=0 during the cold-start window is
        // expected — not a stall. Once normal playback is established, the
        // watchdog detects the real stuck-while-receiving scenario.
        if (fps > 0) {
            if (typeof video.requestVideoFrameCallback !== 'function') edgeTransportRace?.finish();
            firstFrameDecoded = true;
            if (!videoPaused && (abrFps > 0 || lastVideoPlaybackPeer === null)) lastVideoPlaybackPeer = pc;
            // First decoded video frame: report the connection success (with a
            // real costTime) once, for whichever path is on screen. Covers the
            // edge path and the P2P fallback; the P2P leg also reports from its
            // own requestVideoFrameCallback (the report is once-guarded).
            if (firstFrameAt === null) {
                firstFrameAt = Date.now();
                startupMark(firstFrameCallbackArmed ? 'first-frame-stats-observed' : 'first-frame',
                    'source=stats-observation');
                reportPlayOutcome(activePlayConfig, activePlaybackPathName || 'edge');
            }
            if (typeof video.requestVideoFrameCallback !== 'function') {
                reportFirstPresentedFrame(activePlaybackPathName || 'edge');
            }
        }
        observeTelemetryIce(pc, networkStats, byId);
        if (firstFrameDecoded) {
            trackClientFpsForReport(averageDecodedFps, sourceFps, videoActiveForAbr);
            stallWatchdog.update(videoKbps, fps, videoActiveForAbr);
        }

        // currentRoundTripTime is in seconds, and this is the MEDIA path: the
        // selected candidate pair's RTCP-measured round trip (viewer <-> edge
        // node, or <-> publisher over P2P). It is NOT the ppcenter clock-sync
        // RTT (TimeSync's is a different endpoint and several times smaller),
        // so the two are not comparable.
        //
        // Only the selected pair is trusted. The old fallback - "smallest
        // positive RTT among every succeeded candidate pair" - picked a
        // backup/relayed pair (e.g. a 377ms TCP/IPv6 pair) whenever the media
        // pair's own sample was momentarily 0/absent, inventing an RTT the in-
        // use path never had. A recvonly P2P leg genuinely has no RTCP sample
        // much of the time; "—" (unknown) is honest, a backup pair's RTT is
        // not.
        const pairRttSeconds = networkStats?.currentRoundTripTime;
        const rttMs = Number.isFinite(pairRttSeconds) && pairRttSeconds > 0 ? pairRttSeconds * 1000 : null;
        const jitterBufferMs = videoStats?.jitterBufferDelay && videoStats?.jitterBufferEmittedCount
            ? (videoStats.jitterBufferDelay / videoStats.jitterBufferEmittedCount) * 1000
            : 0;
        // Fallback only. Both playback legs now read the OBS SEI (the P2P
        // leg via insertableStreams - see startP2PPlayback), so a real
        // measurement is preferred whenever it is fresh and plausible; this
        // RTT/jitter estimate covers the cold-start window and browsers
        // without encoded insertable streams, and is labelled "(est.)". It
        // carries the same fixed compensation as a real measurement so the
        // two are on the same scale.
        const playoutBufferMs = Number.isFinite(bufferMs) ? bufferMs : 0;
        const estimatedP2PDelayMs = (rttMs ?? 0) / 2 + Math.max(jitterBufferMs, playoutBufferMs) +
            P2P_DELAY_FIXED_COMPENSATION_MS;

        // The selected WebRTC pair may expose an inbound capacity estimate.
        // The received bitrate itself measures the current layer's usage.
        const incomingKbps = Number.isFinite(networkStats?.availableIncomingBitrate)
            ? networkStats.availableIncomingBitrate / 1000
            : 0;
        // Periodic mid-session media RTT check: a UDP pair that is connected
        // but reads above 2s is effectively unusable. Renegotiate this same
        // WHEP session over TCP (one-shot per reader; the reader reverts to
        // UDP after repeated TCP failures).
        const edgeReaderConnected = activePlaybackPathName === 'edge' &&
            reader && activePlaybackPath === reader &&
            reader.state === 'running' && reader.pc &&
            reader.pc.connectionState === 'connected';
        const edgeTcpAvailable = edgeReaderConnected && !reader.conf.transportTrial &&
            !reader.forceTcp && reader.lastAnswerHasTcp === true &&
            reader.canSwitchTransport();
        if (edgeTcpAvailable && !reader.conf.platform && isVideoActive && rttMs > MEDIA_RTT_TCP_RECONNECT_MS) {
            mediaRttHighStreak++;
            if (mediaRttHighStreak >= MEDIA_RTT_TCP_CONFIRMATIONS) {
                mediaRttHighStreak = 0;
                console.warn(`[ICE] Media RTT ${Math.round(rttMs)}ms > ` +
                    `${MEDIA_RTT_TCP_RECONNECT_MS}ms; re-negotiating this WHEP session over TCP`);
                reader.restartWithTcp();
            }
        } else {
            mediaRttHighStreak = 0;
        }
        const emittedDelta = videoSampleSeconds !== null && videoSampleSeconds > 0 &&
            videoStats.jitterBufferEmittedCount - previousVideoReport?.jitterBufferEmittedCount;
        const delayDelta = videoStats?.jitterBufferDelay - previousVideoReport?.jitterBufferDelay;
        const abrSample = {
            videoKbps,
            audioKbps,
            fps: abrFps,
            statsFps: averageDecodedFps,
            sourceFps,
            arrivalFps,
            sampleSeconds: videoSampleSeconds,
            lossPct: videoLossPct,
            audioLossPct,
            hasVideoSample,
            rttMs: rttMs ?? 0,
            candidatePairId: networkStats?.id ?? null,
            isVideoActive,
            layerSwitchRendering,
            protocol: iceProtocol,
            jitterOutputFps: Number.isFinite(emittedDelta) && emittedDelta >= 0 ? emittedDelta / videoSampleSeconds : null,
            jitterDelayMs: emittedDelta > 0 && delayDelta >= 0 ? delayDelta * 1000 / emittedDelta : null,
            frozen,
            freezeSeconds: frozen ? Math.max(0, now - Math.min(videoFreezeSince ?? now,
                lagTracker.stalledSince ?? now)) / 1000 : 0,
            paused: streamParked || (!autoAudioOnly && (videoPaused || (video.paused && !layerSwitchRendering))),
        };
        const abrPhase = !sameVisibilityInterval ? 'visibility_boundary' :
            document.hidden ? 'page_hidden' :
            activePlaybackPathName !== 'edge' ? 'non_edge_path' :
            !controlClient?.ready || controlClient.ws?.readyState !== WebSocket.OPEN
                ? 'control_disconnected' : 'evaluated';
        let downgradeReason = '';
        if (abrPhase === 'evaluated') {
            const abrDecision = abrEngine.update(abrSample);
            if (abrDecision && abrDecision.targetTrackId !== undefined &&
                abrDecision.targetTrackId !== null &&
                abrEngine.isAutoMode) {
                // Allow the ABR-chosen audio-only tier while video is being
                // paused, and the recovery decision while parked there.
                const targetAudio = abrDecision.targetTrackId === abrEngine.audioTrackId;
                const onAudioOnly = abrEngine.currentTrackId === abrEngine.audioTrackId;
                if (!videoPaused || targetAudio || onAudioOnly) {
                    if (abrDecision.decision === 'downgrade') {
                        downgradeReason = abrDecision.reason;
                    }
                    switchMediaTrack(abrDecision.targetTrackId, ABR_REASON_AUTO_BANDWIDTH, {
                        decision: abrDecision.decision,
                        reason: abrDecision.reason,
                        rttMs: rttMs ?? 0,
                        lossPct: videoLossPct,
                        fps: abrFps,
                        sourceFps,
                        incomingKbps,
                    });
                }
            }
        }
        const diagnosticReference = sourceFps ?? arrivalFps;
        const lowDecodeSample = videoActiveForAbr && !video.paused && decodedFrames !== null &&
            diagnosticReference >= 10 && abrFps < diagnosticReference * 0.75;
        lastStats.lowDecodeStreak = lowDecodeSample ? (lastStats.lowDecodeStreak || 0) + 1 : 0;
        const f = (value) => Number.isFinite(value) ? value.toFixed(2) : '-';
        if (!lowDecodeSample) lastStats.lowDecodeLogged = false;
        const severeDecodeSample = lowDecodeSample && abrFps <= diagnosticReference * 0.5;
        const shouldLogDecode = lowDecodeSample && !lastStats.lowDecodeLogged &&
            (severeDecodeSample || lastStats.lowDecodeStreak >= 2);
        if (downgradeReason || shouldLogDecode || lowFpsStallStarted) {
            lastStats.lowDecodeLogged = lowDecodeSample;
            const sampleReason = severeDecodeSample ? 'severe_low_fps' : 'sustained_low_fps';
            console.log(
                '[PP-Decode] reason=' + (downgradeReason || (lowFpsStallStarted ? 'avg_fps_low' : sampleReason)) +
                ' track=' + trackId + ' interval=' + f(videoSampleSeconds) + 's' +
                ' received=' + (receivedFrames ?? '-') + ' decoded=' + (decodedFrames ?? '-') +
                ' avgFps=' + f(averageDecodedFps) +
                ' rtt=' + f(rttMs) + 'ms loss=' + f(videoLossPct) + '%' +
                decodeDiagnosticDetails(videoStats, videoSampleSeconds === null ? null : previousVideoReport, decodedFrames)
            );
        }
        if (playbackDebug) {
            console.log(
                '[PP-ABR] ' +
                'phase=' + abrPhase + ' auto=' + abrEngine.isAutoMode +
                ' track=' + trackId + ' pending=' + abrEngine.pendingTrackId +
                ' decision=' + abrEngine.lastDecision + ' reason=' + (abrEngine.lastReason || '-') +
                ' sample=' + frameSampleStatus + ' interval=' + f(videoSampleSeconds) + 's' +
                ' decodedFrames=' + (decodedFrames ?? '-') + ' receivedFrames=' + (receivedFrames ?? '-') +
                ' decoded=' + f(abrFps) + ' avg=' + f(averageDecodedFps) +
                ' avgWindow=' + f(decodedFpsAverager.sampleSeconds) + 's browser=' + f(videoStats?.framesPerSecond) +
                ' nominal=' + f(sourceFps) + '(' + nominal.origin + ') receive=' + f(arrivalFps) +
                ' upgradeMin=' + f(abrEngine.upgradeMinFps) +
                ' next=' + (abrEngine.videoTrackIds[abrEngine.ladderIndex(trackId) + 1] ?? '-') +
                 ' good=' + abrEngine.goodMediaStreak + ' badSeconds=' + f(abrEngine.lowFpsSeconds) +
                ' lowFpsFor=' + f(abrEngine.lowFpsSeconds) + 's' +
                ' rtt=' + f(rttMs) + 'ms loss=' + f(videoLossPct) + '% incoming=' + f(incomingKbps) + 'kbps'
            );
        }
        // --- Render UI ---
        let html = renderStatGroup('Connection', {
            'Type': activePlaybackPathName === 'p2p' ? 'p2p' : 'edge-node',
            'edge-node-name': activePlaybackPathName === 'p2p' ? null : activeEdgeNodeName,
            'ICE-connection': iceProtocol === 'tcp' || iceProtocol === 'udp' ? iceProtocol.toUpperCase() : null,
        });

        const displayW = videoStats && (video.videoWidth || videoStats.frameWidth);
        const displayH = videoStats && (video.videoHeight || videoStats.frameHeight);
        const videoMime = codecs.get(videoStats?.codecId);
        const audioMime = codecs.get(audioStats?.codecId);
        html += renderStatGroup('Video', {
            'Codec': videoMime?.split('/')[1] || negotiatedCodecs.video,
            'Resolution': displayW && displayH ? `${displayW}x${displayH}` : null,
            'Recv Bitrate': hasVideoSample ? `${videoKbps.toFixed(0)} kbps` : null,
            'FPS (5s avg)': averageDecodedFps?.toFixed(1),
        });
        html += renderStatGroup('Audio', {
            'Codec': audioMime?.split('/')[1] || negotiatedCodecs.audio,
            'Recv Bitrate': hasAudioSample ? `${audioKbps.toFixed(0)} kbps` : null,
            'Jitter': Number.isFinite(audioStats?.jitter) ? `${(audioStats.jitter * 1000).toFixed(1)} ms` : null,
        });

        const p2pFresh = lastP2PDelayMs !== null && (Date.now() - lastP2PDelayAt) < P2P_DELAY_STALE_MS;
        const p2pMeasured = p2pFresh &&
            lastP2PDelayMs >= P2P_DELAY_MIN_PLAUSIBLE_MS && lastP2PDelayMs <= P2P_DELAY_MAX_PLAUSIBLE_MS;
        // Catch-up uses a fresh end-to-end measurement so the jitter buffer
        // target itself cannot trigger a catch-up.
        if (networkStats) catchUpController.update(p2pMeasured ? lastP2PDelayMs : null);
        let p2pLabel = null;
        if (p2pMeasured) {
            p2pLabel = `${lastP2PDelayMs.toFixed(0)} ms (${lastP2PDelaySource === 'sei' ? 'SEI' : 'Relay'})`;
        } else if (rttMs !== null || jitterBufferMs > 0) {
            p2pLabel = `~${estimatedP2PDelayMs.toFixed(0)} ms (est.)`;
        }

        const videoLoadTimeMs = (playStartedAt && firstFrameAt) ? Math.max(0, firstFrameAt - playStartedAt) : null;
        html += renderStatGroup('Network', {
            'Video Load Time': {
                text: videoLoadTimeMs === null ? null : `${videoLoadTimeMs} ms`,
                title: 'Time from sending the play request to decoding the first video frame (the same costTime reported to ppcenter).',
            },
            'RTT (media)': {
                text: rttMs === null ? null : (rttMs < 1 ? '<1 ms' : `${rttMs.toFixed(1)} ms`),
                title: 'Media-path RTT: the selected WebRTC candidate pair\'s round-trip (viewer to edge node, or to publisher over P2P).',
            },
            'P2P Delay': p2pLabel && p2pLabel + (catchUpController.catchingUp ? ' (catching up)' : ''),
            'Stall Count': lagTracker.playbackStallCount,
        });

        statsContainer.innerHTML = html;

        // ── LATENCY_REPORT: send e2e metrics to server every second ──
        if (controlClient && controlClient.ws && controlClient.ws.readyState === WebSocket.OPEN) {
            const loss = currentPacketLoss;
            const fpsVal = averageDecodedFps ?? (videoStats?.framesPerSecond || 0);
            // fps_low is a one-shot rising edge: the client accumulates the
            // low-FPS condition and reports it once, then waits for recovery.
            const fpsLowReport = fpsLowReportPending;
            fpsLowReportPending = false;

            controlClient.sendLatencyReport({
                rtt_ms: rttMs ?? 0,
                jitter_buffer_ms: jitterBufferMs,
                // packets_lost stays the audio+video sum for wire compat; the
                // split is what is actually diagnostic. Audio is forwarded as
                // raw RTP end-to-end while video is re-packetized (and NACK-
                // repaired) on every hop, so the two numbers answer different
                // questions - summing them hides which leg is lossy.
                packets_lost: loss,
                audio_packets_lost: audioLoss,
                video_packets_lost: videoLoss,
                audio_loss_pct: lossRatePct(lossTotals.audioLost, lossTotals.audioRecv) ?? 0,
                video_loss_pct: lossRatePct(lossTotals.videoLost, lossTotals.videoRecv) ?? 0,
                fps: fpsVal,
                source_fps: sourceFps || 0,
                fps_low: fpsLowReport,
                estimated_e2e_ms: estimatedP2PDelayMs
            });
        }

    } catch (e) {
        console.warn("Error updating stats:", e);
    }
}

function renderStatGroup(title, data) {
    let rows = '';
    for (const [key, value] of Object.entries(data)) {
        // A value may be a plain string, or {text, title} to attach a tooltip
        // explaining where the number comes from (e.g. the media-path RTT).
        const isObj = value && typeof value === 'object';
        const text = (isObj ? value.text : value) ?? 'N/A';
        const count = key === 'Stall Count' ? ' data-stall-count' : '';
        const tip = isObj && value.title ? ` title="${value.title}"` : '';
        rows += `<div class="stat-row"${tip}><span class="stat-key">${key}:</span><span class="stat-val"${count}>${text === '' ? 'N/A' : text}</span></div>`;
    }
    return `<div class="stat-group"><div class="stat-title">${title}</div>${rows}</div>`;
}

let videoPaused = false;
let audioPaused = false;

function setMediaPaused(kind, paused) {
    if (!reader || !controlClient) return;
    controlClient.setMediaState({ [kind]: paused ? 'paused' : 'resumed' });
}

function updateMediaState(state) {
    videoPaused = !!heavyLagAudio || state.video === 'paused';
    audioPaused = state.audio === 'paused';
    videoPauseBtn.innerText = videoPaused ? '▶' : '⏸';
    videoPauseBtn.title = videoPaused ? 'Resume Video' : 'Pause Video';
    audioPauseBtn.innerText = audioPaused ? '▶' : '⏸';
    audioPauseBtn.title = audioPaused ? 'Resume Audio' : 'Pause Audio';
    video.style.opacity = videoPaused ? '0.5' : '1';
    if (videoPaused && abrEngine.audioTrackId !== null) {
        if (abrEngine.videoTrackIds.includes(abrEngine.currentTrackId)) lastVideoTrackId = abrEngine.currentTrackId;
        abrEngine.currentTrackId = abrEngine.audioTrackId;
        if (!abrEngine.isAutoMode) layerSelect.value = abrEngine.audioTrackId;
    } else if (abrEngine.currentTrackId === abrEngine.audioTrackId && lastVideoTrackId !== null) {
        abrEngine.currentTrackId = lastVideoTrackId;
        abrEngine.audioOnlyAuto = false;
        console.log(`[ABR] Media resumed; current layer -> ${lastVideoTrackId}`);
    }
    const audioOnly = abrEngine.currentTrackId === abrEngine.audioTrackId;
    if (audioOnly) {
        captureAudioOnlyCover();
    } else {
        hideAudioOnlyCover();
    }
    layerSelect.disabled = videoPaused && !audioOnly;
}

function normalizeSdkPlayOptions(input) {
    if (input && typeof input === 'object') return { ...input };
    const raw = String(input || '').trim();
    if (!raw) return {};
    if (looksLikeUrl(raw)) return { url: raw };
    const parsed = parseStreamInput(raw);
    if (parsed) return { ...parsed };
    return { stream: raw };
}

function normalizeCodecName(value) {
    const codec = String(value || '').trim().toLowerCase();
    return (codec === 'h264' || codec === 'hevc') ? codec : '';
}

function warmPlayKey(opts) {
    return JSON.stringify({
        url: opts.url ? String(opts.url) : '',
        ppcenter: String(opts.ppcenter || DEFAULT_PPCENTER).trim(),
        appId: String(opts.appId || '').trim(),
        streamName: String(opts.streamName || '').trim(),
        codec: normalizeCodecName(opts.codec),
        qualityHeight: qualityHeight(opts.quality),
        p2p: opts.p2p !== undefined ? opts.p2p !== false : preferP2P(),
    });
}

function closeWarmSession() {
    if (!warmSession) return false;

    const w = warmSession;
    warmSession = null;
    streamParked = false;
    if (w.timer) clearTimeout(w.timer);
    if (w.controlClient) {
        try { w.controlClient.close(); } catch { /* best-effort */ }
    }
    if (w.playbackRace) {
        try { w.playbackRace.stop(); } catch { /* best-effort */ }
    } else if (w.reader) {
        try { w.reader.close(); } catch { /* best-effort */ }
    } else if (w.activePlaybackPath && typeof w.activePlaybackPath.stop === 'function') {
        try { w.activePlaybackPath.stop('warm_expired'); } catch { /* best-effort */ }
    }
    if (video.srcObject === w.stream) video.srcObject = null;
    clearAudioOnlyCover();
    return true;
}

// Park the active session instead of tearing it down. Keeping the WHEP peer
// connection, control WebSocket and the video element's srcObject alive lets
// the next play() with the same stream reuse the already-negotiated ICE/DTLS;
// only the cold start of a fresh WebRTC session pays the network's handshake
// latency (roughly one second on IPv4 compared with sub-500ms on IPv6).
function parkWarmSession() {
    stopStartupMediaStats(startupTrace);
    if (streamParked) return true;
    if (!reader && !playbackRace && !activePlaybackPath) return false;
    if (!currentMediaStream || !sdkLastPlayOptions) return false;
    edgeTransportRace?.finish();

    closeWarmSession();
    stopPlaySession('client_stopped');
    if (mediaRecorder && mediaRecorder.state === 'recording') mediaRecorder.stop();
    if (playRequestAbortController) {
        playRequestAbortController.abort();
        playRequestAbortController = null;
    }
    if (timeSync) {
        timeSync.stop();
        timeSync = null;
    }
    if (statsInterval) {
        clearInterval(statsInterval);
        statsInterval = null;
    }
    pauseVideoIntentionally();
    catchUpController.reset();
    stallWatchdog.reset();
    lagTracker.reset();
    statsContainer.innerHTML = '<div style="color: #888; text-align: center;">Stopped</div>';
    wsStatusDot.classList.remove('ws-connected');
    wsStatusDot.classList.remove('ws-disconnected');
    layerSelect.disabled = true;
    layerSelect.innerHTML = '<option value="-1">Auto</option>';
    abrEngine.setAutoMode(true);
    abrEngine.reset();
    previousTrackType = null;
    updateActionButtonsState();

    const warm = {
        key: warmPlayKey(sdkLastPlayOptions),
        opts: { ...sdkLastPlayOptions },
        reader,
        playbackRace,
        controlClient,
        activePlaybackPath,
        activePlaybackPathName,
        activeEdgeNodeName,
        activePlayConfig,
        manualStream,
        stream: currentMediaStream,
        codec: activePlaybackCodec,
        expiresAt: Date.now() + WARM_SESSION_TTL_MS,
        timer: null,
    };
    warm.timer = setTimeout(() => closeWarmSession(), WARM_SESSION_TTL_MS);
    warmSession = warm;
    streamParked = true;

    // The video element keeps srcObject (paused) on purpose: the browser's
    // receiver/decoder stay warm, so reattaching is immediate. Only the module
    // globals are cleared; the warmSession above owns the objects.
    reader = null;
    playbackRace = null;
    controlClient = null;
    activePlaybackPath = null;
    activePlaybackPathName = 'edge';
    activeEdgeNodeName = '';
    activePlayConfig = null;
    manualStream = null;
    sdkLastPlayOptions = null;
    currentMediaStream = null;
    return true;
}

async function waitForFirstFrame(timeoutMs = 8000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        if (firstFrameDecoded || firstFrameAt !== null) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return false;
}

function tryReuseWarmSession(opts) {
    if (!warmSession) return false;
    if (warmSession.key !== warmPlayKey(opts)) return false;
    if (Date.now() >= warmSession.expiresAt) {
        closeWarmSession();
        return false;
    }
    const pc = (warmSession.reader && warmSession.reader.pc) ||
        (warmSession.activePlaybackPath && warmSession.activePlaybackPath.pc);
    if (!pc || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        closeWarmSession();
        return false;
    }

    const w = warmSession;
    warmSession = null;
    streamParked = false;
    if (w.timer) clearTimeout(w.timer);

    reader = w.reader;
    playbackRace = w.playbackRace;
    controlClient = w.controlClient;
    activePlaybackPath = w.activePlaybackPath;
    activePlaybackPathName = w.activePlaybackPathName || 'edge';
    activeEdgeNodeName = w.activeEdgeNodeName || '';
    activePlayConfig = w.activePlayConfig;
    manualStream = w.manualStream;
    sdkLastPlayOptions = { ...w.opts };

    const generation = ++readerGeneration;
    resetSessionState();
    currentMediaStream = w.stream;
    activePlaybackCodec = w.codec;
    updatePlaybackCodecStatus(w.codec);
    pendingQualityTarget = opts.quality !== undefined ? opts.quality : null;
    playStartedAt = Date.now();
    firstFrameAt = null;
    playOutcomeReported = false;
    playOutcomeCondition = null;
    playReportIpv4 = '';

    startupMark('token', '(reused)');
    startupMark('decision', '(reused)');
    startupMark('whep-connected', '(reused)');

    if (activePlayConfig && activePlayConfig.ppcenter) startTimeSync(activePlayConfig.ppcenter);
    video.srcObject = currentMediaStream;
    video.play().catch((err) => {
        if (err && err.name === 'AbortError') return;
        console.warn('[Warm] play() after reattach failed:', err);
    });
    if (abrEngine.currentTrackId === abrEngine.audioTrackId) {
        if (audioOnlyCover) audioOnlyCover.style.display = 'block';
        else captureAudioOnlyCover();
    } else {
        hideAudioOnlyCover();
    }
    lastStats.timestamp = Date.now();
    statsInterval = setInterval(updateStats, 1000);
    armFirstVideoFrameCallback(generation);
    return true;
}

async function apiPlay(input = {}) {
    const opts = normalizeSdkPlayOptions(input);
    const trace = startupBegin();
    const cfg = sdkConfig();
    if (opts.natProbe !== undefined) cfg.natProbe = opts.natProbe !== false;
    if (opts.natProbeGraceMs !== undefined) cfg.natProbeGraceMs = clampNatProbeGrace(opts.natProbeGraceMs);
    if (opts.tokenCache !== undefined) cfg.tokenCache = opts.tokenCache !== false;
    if (cfg.natProbeGraceMs !== undefined) natProbeGraceMs = clampNatProbeGrace(cfg.natProbeGraceMs);
    const ppcenter = String(opts.ppcenter || DEFAULT_PPCENTER).trim() || DEFAULT_PPCENTER;
    let codec = normalizeCodecName(opts.codec);

    if (opts.p2p !== undefined && p2pCheckbox) {
        p2pCheckbox.checked = opts.p2p !== false;
    }

    if (opts.url) {
        const url = String(opts.url).trim();
        if (!isWhepUrl(url)) throw new Error(WHEP_ONLY_MESSAGE);
        if (tryReuseWarmSession({ ...opts, url, ppcenter })) return true;
        stopStream();
        const generation = ++readerGeneration;
        edgeAuthRefreshed = false;
        sdkLastPlayOptions = { ...opts, url, ppcenter };
        manualStream = null;
        lastStartManual = false;
        resetSessionState();
        pendingQualityTarget = opts.quality !== undefined ? opts.quality : null;
        await startDirectWhepUrl(url, generation, ppcenter);
        return true;
    }

    let appId = String(opts.appId || '').trim();
    let streamName = String(opts.streamName || '').trim();
    if ((!appId || !streamName) && opts.stream) {
        const parsed = parseStreamInput(opts.stream);
        if (parsed) {
            appId = appId || parsed.appId;
            streamName = streamName || parsed.streamName;
            codec = codec || parsed.codec;
        }
    }
    if (!appId || !streamName) {
        throw new Error('play requires appId + streamName, or a WHEP url');
    }

    if (tryReuseWarmSession({ ...opts, appId, streamName, codec, ppcenter })) return true;

    stopStream();
    const generation = ++readerGeneration;
    edgeAuthRefreshed = false;
    manualStream = { appId, streamName, codec };
    lastStartManual = true;
    sdkLastPlayOptions = { ...opts, appId, streamName, codec, ppcenter };
    if (streamInputEl) {
        streamInputEl.value = [appId, streamName, codec].filter(Boolean).join('/');
    }

    resetSessionState();
    pendingQualityTarget = opts.quality !== undefined ? opts.quality : null;
    ensurePlaybackCodec();

    try {
        const { txTime, txSecret } = opts;
        if (txTime && txSecret) startupMark('token', '(provided)', trace);
        startTimeSync(ppcenter);
        await startFromPpcenter({
            ppcenter, appId, streamName, codec, txTime, txSecret,
            clientId: newClientId(), requestRegion: '',
        }, generation);
        return true;
    } catch (error) {
        console.warn('[Main] SDK playback failed:', error);
        if (statsContainer) {
            statsContainer.innerHTML = '';
            const errorEl = document.createElement('div');
            errorEl.style.cssText = 'color: red; text-align: center;';
            errorEl.textContent = `Error: ${error.message}`;
            statsContainer.appendChild(errorEl);
        }
        throw error;
    }
}

let preconnectPromise = null;
async function apiPreconnect(input = {}) {
    if (warmSession || streamParked) return true;
    if (preconnectPromise) return preconnectPromise;

    const opts = normalizeSdkPlayOptions(input);
    preconnectPromise = (async () => {
        const ok = await apiPlay(opts);
        if (!ok) return false;
        await waitForFirstFrame();
        return parkWarmSession();
    })().finally(() => {
        preconnectPromise = null;
    });
    return preconnectPromise;
}

function resolveQualityValue(target) {
    if (target === undefined || target === null) return null;
    const raw = String(target).trim();
    if (!raw) return null;
    const lower = raw.toLowerCase();
    if (lower === 'auto' || lower === 'abr' || lower === '-1') return 'auto';

    const tracks = (controlClient && Array.isArray(controlClient.tracks)) ? controlClient.tracks : [];
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && tracks.some((t) => Number(t.id) === numeric)) {
        return String(numeric);
    }

    const videos = tracks.filter((t) => t.type === 'video');
    let match = videos.find((t) => String(t.id) === raw);
    if (!match) match = videos.find((t) => String(t.label || '').toLowerCase() === lower);
    if (!match) {
        const resolution = lower.match(/(\d{3,4})\s*p?/);
        if (resolution) {
            const height = Number(resolution[1]);
            match = videos.find((t) => Number(t.height) === height);
        }
    }
    if (!match) match = videos.find((t) => t.height && lower.includes(`${t.height}p`));
    return match ? String(match.id) : null;
}

function apiSwitchQuality(target) {
    if (!controlClient || !Array.isArray(controlClient.tracks) || controlClient.tracks.length === 0) {
        pendingQualityTarget = target;
        return false;
    }
    const value = resolveQualityValue(target);
    if (value === null) return false;
    if (layerSelect) layerSelect.value = value;
    return applyLayerSelection(value);
}

function apiConnectP2P(enabled = true) {
    const on = enabled !== false;
    if (p2pCheckbox) p2pCheckbox.checked = on;
    if (sdkLastPlayOptions) {
        sdkLastPlayOptions = { ...sdkLastPlayOptions, p2p: on };
        if (reader || playbackRace || activePlaybackPath) {
            apiPlay(sdkLastPlayOptions).catch((error) => {
                console.warn('[Main] P2P switching failed:', error && error.message);
            });
        }
    } else if ((reader || playbackRace || activePlaybackPath) && p2pCheckbox &&
        typeof Event === 'function') {
        p2pCheckbox.dispatchEvent(new Event('change'));
    }
    return on;
}

function apiSetMediaPaused(kind, paused = true) {
    const wantPaused = paused !== false;
    if (kind === 'video' && !wantPaused && heavyLagAudio) {
        leaveHeavyLagAudio();
        videoPaused = false;
    }
    if (controlClient) {
        controlClient.setMediaState({ [kind]: wantPaused ? 'paused' : 'resumed' });
        return wantPaused;
    }
    if (kind === 'video') {
        videoPaused = wantPaused;
        if (wantPaused) pauseVideoIntentionally();
        else video.play().catch(() => {});
    } else {
        audioPaused = wantPaused;
        const stream = video.srcObject;
        if (stream && typeof stream.getAudioTracks === 'function') {
            stream.getAudioTracks().forEach((track) => { track.enabled = !wantPaused; });
        }
    }
    return wantPaused;
}

function apiMute(muted) {
    video.muted = muted !== false;
    updateMuteBtnLabel();
    return video.muted;
}

function apiStatistics(show) {
    if (!statsContainer) return false;
    statsContainer.classList.toggle('collapsed', show === false);
    return show !== false;
}

function apiGetTracks() {
    return (controlClient && Array.isArray(controlClient.tracks)) ? controlClient.tracks.slice() : [];
}

function apiGetState() {
    return {
        playing: !streamParked && !!(reader || playbackRace || activePlaybackPath),
        path: activePlaybackPathName || 'edge',
        videoPaused,
        audioPaused,
        muted: video.muted,
        recording: !!(mediaRecorder && mediaRecorder.state === 'recording'),
        quality: layerSelect ? layerSelect.value : null,
        p2p: preferP2P(),
        statisticsVisible: statsContainer ? !statsContainer.classList.contains('collapsed') : false,
        tracks: apiGetTracks(),
    };
}

if (typeof window !== 'undefined') {
    window.pplayer = Object.assign(window.pplayer || {}, {
        play: apiPlay,
        preconnect: apiPreconnect,
        exit: (options = {}) => {
            const force = !!(options && options.force);
            pendingQualityTarget = null;
            const parked = !force && parkWarmSession();
            if (!parked) {
                closeWarmSession();
                stopStream();
            }
            sdkLastPlayOptions = null;
            return true;
        },
        switch_quality: apiSwitchQuality,
        connect_p2p: apiConnectP2P,
        pause_video: (paused = true) => apiSetMediaPaused('video', paused),
        pause_audio: (paused = true) => apiSetMediaPaused('audio', paused),
        mute: () => apiMute(true),
        unmute: () => apiMute(false),
        snapshot: captureSnapshot,
        record: toggleRecording,
        fullscreen: requestPlayerFullscreen,
        show_statistics: () => apiStatistics(true),
        hide_statistics: () => apiStatistics(false),
        get_tracks: apiGetTracks,
        get_state: apiGetState,
    });
}

// The page should just play on open: a signed link, a console ?url= preview,
// ?appId=&streamName=, or the Stream box's default (the console homepage links
// here with no params). A partial query string is surfaced as a link error
// instead.
// Start the low-battery layer cap as early as possible; it resolves
// asynchronously and applies to the current and any later session.
initBatteryPolicy();

(function autoStartFromQuery() {
    if (typeof window !== 'undefined' && window.__PPPLAYER_SDK__) return;
    prefillStreamInput();
    try {
        parsePlayRequest(window.location.search);
    } catch (error) {
        showLinkNotice(error.message);
        return;
    }
    if (new URLSearchParams(window.location.search).get('autoplay') !== '0') {
        startStream(false);
    }
})();


};

__modules["/ppplayer.mjs"] = function (module, exports, __require) {
// Polyfill for crypto.randomUUID on non-HTTPS origins
if (typeof crypto !== "undefined" && !crypto.randomUUID) {
    crypto.randomUUID = function() {
        return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function(c) {
            const r = Math.random() * 16 | 0;
            return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
        });
    };
}

// Cap UDP<->TCP transport flapping. A transport that has actually stayed
// connected for this long resets the budget for a later network change.
const MAX_TRANSPORT_SWITCHES = 2;
const TRANSPORT_STABLE_RESET_MS = 15000;

// Remember which ICE transport actually connected last. The next WHEP
// platform connection to the same edge starts with it for 30 minutes.
const ICE_TRANSPORT_STORAGE_KEY = 'pplayer.iceTransport.v2:';
const ICE_TRANSPORT_TTL_MS = 30 * 60 * 1000;

function readRememberedIceTransport(url) {
    try {
        if (typeof localStorage === 'undefined') return null;
        const key = ICE_TRANSPORT_STORAGE_KEY + new URL(url).origin;
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        const saved = JSON.parse(raw);
        if (!saved || (saved.transport !== 'tcp' && saved.transport !== 'udp')) {
            return null;
        }
        if (!Number.isFinite(saved.expiresAt) || Date.now() >= saved.expiresAt) {
            localStorage.removeItem(key);
            return null;
        }
        return saved.transport;
    } catch (e) {
        return null;
    }
}

function rememberIceTransport(url, transport) {
    try {
        if (typeof localStorage === 'undefined') return;
        const key = ICE_TRANSPORT_STORAGE_KEY + new URL(url).origin;
        if (!transport) {
            localStorage.removeItem(key);
            return;
        }
        if (transport !== 'tcp' && transport !== 'udp') return;
        localStorage.setItem(key, JSON.stringify({
            transport,
            expiresAt: Date.now() + ICE_TRANSPORT_TTL_MS,
        }));
    } catch (e) { /* private mode / storage disabled */ }
}

// WHEP prefers UDP when the edge offers it. SDP filtering also supports
// explicitly selecting TCP for a startup retry.
function iceCandidateTransport(value) {
    const text = String(value || '');
    const rest = text.startsWith('a=candidate:')
        ? text.slice('a=candidate:'.length)
        : text;
    return (rest.split(' ')[2] || '').toLowerCase();
}

function preferUdpSdp(sdp, label) {
    const text = String(sdp || '');
    const lines = text.split('\r\n');
    let udp = 0;
    let tcp = 0;
    for (const line of lines) {
        if (!line.startsWith('a=candidate:')) continue;
        const transport = iceCandidateTransport(line);
        if (transport === 'udp') udp++;
        else if (transport === 'tcp') tcp++;
    }
    if (udp === 0 && tcp > 0) {
        // The edge could not offer UDP at all: fall back to TCP rather than
        // failing the session.
        console.warn(`[${label}] No UDP candidate in the answer; falling back to TCP (${tcp} TCP candidate(s))`);
        return text;
    }
    if (udp === 0) {
        console.warn(`[${label}] No UDP or TCP candidates in the answer`);
        return text;
    }
    let dropped = 0;
    const kept = [];
    for (const line of lines) {
        if (line.startsWith('a=candidate:') && iceCandidateTransport(line) !== 'udp') {
            dropped++;
            continue;
        }
        kept.push(line);
    }
    if (dropped > 0) {
        playbackDebugLog(`[${label}] UDP preferred: kept ${udp} UDP candidate(s), ` +
            `discarded ${dropped} non-UDP (TCP) candidate(s)`);
    }
    return kept.join('\r\n');
}

function sdpCandidateCounts(sdp) {
    let udp = 0;
    let tcp = 0;
    for (const line of String(sdp || '').split('\r\n')) {
        if (!line.startsWith('a=candidate:')) continue;
        const transport = iceCandidateTransport(line);
        if (transport === 'udp') udp++;
        else if (transport === 'tcp') tcp++;
    }
    return { udp, tcp };
}

function sdpHasTcp(sdp) {
    return sdpCandidateCounts(sdp).tcp > 0;
}

// Inverse of preferUdpSdp: keep only TCP candidates. Used for the one-shot
// connect-time fallback when the initial UDP pair's RTT is very high and the
// edge offers a TCP listener.
function tcpOnlySdp(sdp, label) {
    const text = String(sdp || '');
    let dropped = 0;
    const kept = [];
    for (const line of text.split('\r\n')) {
        if (line.startsWith('a=candidate:')) {
            const transport = iceCandidateTransport(line);
            if (transport !== 'tcp') {
                dropped++;
                continue;
            }
        }
        kept.push(line);
    }
    if (dropped > 0) {
        playbackDebugLog(`[${label}] TCP-only: discarded ${dropped} non-TCP candidate(s)`);
    }
    return kept.join('\r\n');
}

// SELECT_LAYER reason that tells mmx this switch is the client carrying out
// its own ABR_RECOMMEND, not a user's manual pick - must match
// abrReasonAutoBandwidth in ppmmx's abr_ws_handler.go exactly, since the
// server keys off this string to decide whether to leave auto mode on.
const ABR_REASON_AUTO_BANDWIDTH = 'auto_bandwidth';

// jitteredDelay spreads out reconnect timing instead of using a fixed
// interval: if one Edge node drops at scale, every pplayer session attached
// to it hits its retry branch at roughly the same moment, and a fixed delay
// means they'd all retry again at the same moment too - a thundering herd
// that can hit the just-recovered Edge with a synchronized spike right when
// it's weakest. Returns a value in [baseMs, 2*baseMs), so a retry is never
// faster than before (baseMs was chosen for a reason) but is spread out
// across up to double that window.
function jitteredDelay(baseMs) {
  return baseMs + Math.random() * baseMs;
}

const CONTROL_WS_RETRY_BASE_MS = 1000;
const CONTROL_WS_RETRY_MAX_MS = 15000;
const CONTROL_WS_HANDSHAKE_MS = 15000;
const CONTROL_WS_PING_MS = 10000;
const CONTROL_WS_IDLE_MS = 45000;

// ==========================================
// 1. MMX Control Client (WebSocket Protocol)
// ==========================================
class MMXControlClient {
    constructor(whepUrl, sessionId, callbacks) {
        this.sessionId = sessionId;
        this.callbacks = callbacks || {};
        this.ws = null;
        this.pingInterval = null;
        this.tracks = [];
        this.ready = false;
        this.isIntentionalClose = false;
        this.reconnectTimer = null;
        this.handshakeTimer = null;
        this.reconnectDelay = CONTROL_WS_RETRY_BASE_MS;
        this.lastMessageAt = 0;
        this.pendingDetach = null;
        this.detached = false;
        this.pathName = '';
        this.wsHost = '';
        this.wsProtocol = 'ws:';

        this._setEndpoint(whepUrl, sessionId);
        playbackDebugLog(`[WS] Path: ${this.pathName}, URL: ${this.wsUrl}`);

        this.connect();
    }

    _endpointFor(whepUrl) {
        let pathName = '';
        let wsHost = '';
        let wsProtocol = 'ws:';
        try {
            const urlObj = new URL(whepUrl);
            wsHost = urlObj.host;
            wsProtocol = urlObj.protocol === 'https:' ? 'wss:' : 'ws:';
            const parts = urlObj.pathname.split('/');
            const whepIndex = parts.indexOf('whep');
            if (whepIndex > 0) {
                pathName = parts.slice(1, whepIndex).join('/');
            } else {
                // Should always find 'whep' in a real WHEP URL; if not,
                // don't silently substitute a placeholder path — surface it
                // so a misrouted WS control connection is obvious, not a
                // silent path=live/stream that never matches anything real.
                console.error(`[WS] '${whepUrl}' does not look like a WHEP URL (no 'whep' path segment)`);
            }
        } catch (e) {
            console.error('[WS] URL Parse Error:', e);
        }
        return { wsProtocol, wsHost, pathName };
    }

    _setEndpoint(whepUrl, sessionId) {
        const endpoint = this._endpointFor(whepUrl);
        this.wsProtocol = endpoint.wsProtocol;
        this.wsHost = endpoint.wsHost;
        this.pathName = endpoint.pathName;
        this.sessionId = sessionId;
        this.wsUrl = `${endpoint.wsProtocol}//${endpoint.wsHost}/ws/control?session_id=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(endpoint.pathName)}`;
    }

    canReuseFor(whepUrl) {
        if (this.isIntentionalClose) return false;
        const endpoint = this._endpointFor(whepUrl);
        return endpoint.wsProtocol === this.wsProtocol &&
            endpoint.wsHost === this.wsHost &&
            endpoint.pathName === this.pathName;
    }

    rebind(whepUrl, sessionId, callbacks) {
        if (callbacks) this.callbacks = callbacks;
        if (this.isIntentionalClose) return;
        this._setEndpoint(whepUrl, sessionId);
        playbackDebugLog(`[WS] Rebind session: ${sessionId}, URL: ${this.wsUrl}`);
        if (this.handshakeTimer !== null) {
            clearTimeout(this.handshakeTimer);
            this.handshakeTimer = null;
        }
        if (this.reconnectTimer !== null) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        this.ready = false;
        this.detached = true;
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            const ws = this.ws;
            try {
                ws.send(JSON.stringify({
                    msg_id: crypto.randomUUID(),
                    type: 'ATTACH_SESSION',
                    timestamp: Math.floor(Date.now() / 1000),
                    data: { session_id: sessionId },
                }));
            } catch (e) {
                console.warn('[WS] Attach failed:', e);
                ws.close();
                return;
            }
            this.handshakeTimer = setTimeout(() => {
                if (this.ws === ws && !this.ready) ws.close();
            }, CONTROL_WS_HANDSHAKE_MS);
        } else if (this.ws) {
            // Socket is still connecting to the previous session's URL.
            this.ws.close();
        } else {
            this.reconnectDelay = CONTROL_WS_RETRY_BASE_MS;
            this.connect();
        }
    }

    detach() {
        if (this.isIntentionalClose) return Promise.resolve();
        this.ready = false;
        this.detached = true;
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            return Promise.resolve();
        }
        return new Promise((resolve) => {
            let settled = false;
            let timeout = null;
            const finish = () => {
                if (settled) return;
                settled = true;
                if (timeout !== null) clearTimeout(timeout);
                if (this.pendingDetach === finish) this.pendingDetach = null;
                resolve();
            };
            timeout = setTimeout(finish, 500);
            this.pendingDetach = finish;
            try {
                this.ws.send(JSON.stringify({
                    msg_id: crypto.randomUUID(),
                    type: 'DETACH_SESSION',
                    timestamp: Math.floor(Date.now() / 1000),
                    data: {},
                }));
            } catch (e) {
                finish();
            }
        });
    }

    connect() {
        if (this.isIntentionalClose || this.ws) return;
        this.reconnectTimer = null;

        playbackDebugLog(`[WS] Connecting...`);
        const ws = this.ws = new WebSocket(this.wsUrl);
        this.handshakeTimer = setTimeout(() => {
            if (this.ws === ws && !this.ready) ws.close();
        }, CONTROL_WS_HANDSHAKE_MS);

        ws.onopen = () => {
            if (this.ws !== ws) return;
            playbackDebugLog('[WS] Connected');
            this.lastMessageAt = Date.now();
            this.startHeartbeat();
        };

        ws.onmessage = (event) => {
            if (this.ws !== ws) return;
            try {
                const msg = JSON.parse(event.data);
                this.lastMessageAt = Date.now();
                this.handleMessage(msg);
            } catch (e) {
                console.error('[WS] Processing error:', e);
            }
        };

        ws.onclose = (e) => {
            if (this.ws !== ws) return;
            this.ws = null;
            this.ready = false;
            clearTimeout(this.handshakeTimer);
            playbackDebugLog(`[WS] Closed (Code: ${e.code}, Reason: ${e.reason})`);
            this.stopHeartbeat();
            if (this.pendingDetach) this.pendingDetach();
            this.callbacks.onDisconnected?.();
            if (this.isIntentionalClose) return;
            const delay = jitteredDelay(this.reconnectDelay);
            this.reconnectDelay = Math.min(this.reconnectDelay * 2, CONTROL_WS_RETRY_MAX_MS);
            console.warn(`[WS] Control disconnected; retrying in ${Math.round(delay)}ms`);
            this.reconnectTimer = setTimeout(() => this.connect(), delay);
        };

        ws.onerror = () => {
            if (this.ws === ws) ws.close();
        };
    }

    handleMessage(msg) {
        if (!msg) return;
        const data = msg.data || msg.payload || {};

        switch (msg.type) {
            case 'TRACKS_INFO':
                let tracks = [];
                let activeId = null;

                if (Array.isArray(data)) {
                    tracks = data;
                } else if (data && Array.isArray(data.tracks)) {
                    tracks = data.tracks;
                    activeId = data.active_track_id;
                } else {
                    console.warn('[WS] Invalid TRACKS_INFO format:', msg);
                    return;
                }

                this.tracks = tracks;
                if (!this.ready) {
                    this.ready = true;
                    this.detached = false;
                    clearTimeout(this.handshakeTimer);
                    this.reconnectDelay = CONTROL_WS_RETRY_BASE_MS;
                    this.callbacks.onConnected?.();
                }
                if (this.callbacks.onTracksInfo) {
                    this.callbacks.onTracksInfo(tracks, activeId);
                }
                break;

            case 'LAYER_SWITCHED':
                playbackDebugLog(`[WS] Layer switched to Track ID: ${data.current_track_id}`);
                if (this.callbacks.onLayerSwitched) {
                    this.callbacks.onLayerSwitched(data.current_track_id);
                }
                break;

            case 'MEDIA_STATE':
                if (this.callbacks.onMediaState) this.callbacks.onMediaState(data);
                break;

            case 'OBS_TIMESTAMP':
                // The OBS absolute-timestamp mmx extracted from the publisher's
                // own bitstream SEI (see docs/obs-abs-timestamp-protocol.md in
                // the OBS repo) - works the same for RTMP/SRT/WHIP ingest since
                // SEI is embedded in the codec bitstream, not a protocol-specific
                // side channel. data: { timestamp }
                if (this.callbacks.onObsTimestamp) this.callbacks.onObsTimestamp(data);
                break;

            case 'ABR_MODE':
                // Who is currently driving layer selection. Sent on connect
                // and in reply to SET_ABR_MODE, so a reconnecting client
                // resyncs rather than assuming its own last known value.
                if (this.callbacks.onABRMode) this.callbacks.onABRMode(!!data.auto);
                break;

            case 'BANDWIDTH_ESTIMATE':
                // Legacy server telemetry. This player uses local receive stats.
                break;

            case 'ABR_RECOMMEND':
                // The server's suggested layer, computed from the bandwidth
                // estimate (see abr_controller.go). The server does not
                // switch anything itself - execution (calling selectLayer,
                // which is what actually asks mmx to switch) is this
                // client's job, so the same TrackSelector.Select code path
                // handles every switch, automatic or manual, and a user's
                // manual pick can never be silently overridden by a
                // concurrent server-side one.
                if (this.callbacks.onAbrRecommend) {
                    this.callbacks.onAbrRecommend(data.target_track_id);
                }
                break;

            case 'ERROR':
                const errMsg = data?.message || data?.error || 'Unknown Error';
                const errCode = data?.code || 'N/A';
                console.error(`[WS] Server Error: ${errMsg} (${errCode})`);
                break;

            case 'DETACHED':
                if (this.pendingDetach) this.pendingDetach();
                break;

            case 'PONG':
                break;

            default:
                console.warn('[WS] Unknown message type:', msg.type);
        }
    }

    selectLayer(trackId, reason = 'manual') {
        if (this.detached) {
            playbackDebugLog(`[WS] Cannot switch layer while detached: id=${trackId} reason=${reason}`);
            return;
        }
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            console.warn('[WS] Cannot switch layer: WebSocket not connected');
            return;
        }
        
        const msg = {
            msg_id: crypto.randomUUID(),
            type: 'SELECT_LAYER',
            timestamp: Math.floor(Date.now() / 1000),
            data: {
                target_track_id: parseInt(trackId),
                reason: reason 
            }
        };
        
        playbackDebugLog(`[WS] Sending SELECT_LAYER id=${trackId} reason=${reason}`);
        this.ws.send(JSON.stringify(msg));
    }

    // Synchronizes the viewer's auto/manual mode with the control socket.
    setABRMode(auto) {
        if (this.detached || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
            if (!this.detached) console.warn('[WS] Cannot set ABR mode: WebSocket not connected');
            return false;
        }
        this.ws.send(JSON.stringify({
            msg_id: crypto.randomUUID(),
            type: 'SET_ABR_MODE',
            timestamp: Math.floor(Date.now() / 1000),
            data: { auto: !!auto }
        }));
        playbackDebugLog(`[WS] Sending SET_ABR_MODE auto=${!!auto}`);
        return true;
    }

    setMediaState(state) {
        if (this.detached || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
        this.ws.send(JSON.stringify({
            msg_id: crypto.randomUUID(),
            type: 'SET_MEDIA_STATE',
            timestamp: Math.floor(Date.now() / 1000),
            data: state
        }));
        return true;
    }

    sendLatencyReport(stats) {
        if (this.detached || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        
        const msg = {
            type: 'LATENCY_REPORT',
            timestamp: Math.floor(Date.now() / 1000),
            data: {
                rtt_ms: stats.rtt_ms || 0,
                jitter_buffer_ms: stats.jitter_buffer_ms || 0,
                packets_lost: stats.packets_lost || 0,
                // Per-kind split (see main.js's updateStats): audio is
                // forwarded as raw RTP end-to-end and has no NACK repair,
                // video is re-packetized and repaired on every hop, so only
                // the split tells upstream loss apart from last-hop loss.
                audio_packets_lost: stats.audio_packets_lost || 0,
                video_packets_lost: stats.video_packets_lost || 0,
                audio_loss_pct: stats.audio_loss_pct || 0,
                video_loss_pct: stats.video_loss_pct || 0,
                fps: stats.fps || 0,
                source_fps: stats.source_fps || 0,
                fps_low: stats.fps_low === true,
                estimated_e2e_ms: stats.estimated_e2e_ms || 0
            }
        };
        this.ws.send(JSON.stringify(msg));
    }

    startHeartbeat() {
        this.stopHeartbeat();
        this.pingInterval = setInterval(() => {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                if (Date.now() - this.lastMessageAt >= CONTROL_WS_IDLE_MS) this.ws.close();
                else this.ws.send(JSON.stringify({ type: 'PING' }));
            }
        }, CONTROL_WS_PING_MS);
    }

    stopHeartbeat() {
        if (this.pingInterval) {
            clearInterval(this.pingInterval);
            this.pingInterval = null;
        }
    }

    close() {
        // [Added] Mark as intentional close so it does not trigger a reconnect
        this.isIntentionalClose = true;
        if (this.pendingDetach) this.pendingDetach();
        
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        clearTimeout(this.handshakeTimer);
        this.ready = false;
        this.stopHeartbeat();
        
        if (this.ws) {
            const ws = this.ws;
            this.ws = null;
            ws.close();
        }
    }
}

// ==========================================
// 2. MediaMTX WebRTC Reader (WHEP)
// ==========================================
// A 404 from the WHEP endpoint means the path itself no longer exists (the
// publisher stopped). Retrying that URL forever just produces a reconnect
// storm, so after this many consecutive 404s the reader stops and waits for a
// new play request; a short publisher reconnect is still ridden out because a
// successful WHEP POST resets the counter.
const STREAM_GONE_MAX_404 = 5;
const WHEP_CONNECT_TIMEOUT_MS = 8000;
const ICE_SERVER_CACHE_TTL_MS = 5 * 60 * 1000;
const iceServerCache = new Map();
class MediaMTXWebRTCReader {
  constructor(conf) {
    this.retryPause = Number(conf.retryPause) > 0 ? Number(conf.retryPause) : 2000;
    this.conf = conf;
    this.state = 'getting_codecs';
    this.restartTimeout = null;
    this.upgradeConnectTimer = null;
    this.connectTimer = null;
    this.pc = null;
    this.offerData = null;
    this.sessionUrl = null;
    this.queuedCandidates = [];
    // Start with the transport that last connected successfully (30min TTL);
    // otherwise UDP preference. A one-shot startup retry can still explicitly
    // select TCP when the current session supports it.
    this.forceTcp = (conf.transport || (conf.platform && readRememberedIceTransport(conf.url))) === 'tcp';
    this.layerIcePreference = conf.layerIcePreference;
    this.pendingLayerAfterTransportSwitch = null;
    // Only switch to a transport advertised by the last answer.
    this.lastAnswerHasTcp = false;
    this.lastAnswerHasUdp = false;
    // Bounded UDP<->TCP alternation: even when both transports keep failing,
    // stop switching after this many changes and keep retrying the last one.
    this.transportSwitchCount = 0;
    this.transportStableTimer = null;
    // A failed TCP path cannot re-trigger the one-shot startup fallback.
    this.tcpFallbackAttempted = false;
    // The ICE-connected early check runs once per reader.
    this.tcpEarlyChecked = false;
    // Consecutive WHEP 404s; see STREAM_GONE_MAX_404.
    this.notFoundAttempts = 0;
    this.nonAdvertisedCodecs = [];
    this.timingAttempt = 0;
    this.#getNonAdvertisedCodecs();
  }

  get sessionId() {
      // Prefer session UUID from ID header (set during WHEP POST response)
      if (this._sessionUUID) return this._sessionUUID;
      // Fallback: extract from session URL tail (WHEP secret)
      if (!this.sessionUrl) return null;
      try {
          const urlParts = this.sessionUrl.split('/');
          return urlParts[urlParts.length - 1] || null;
      } catch (e) {
          return null;
      }
  }

  close() {
    const staleSessionUrl = this.sessionUrl;
    this.state = 'closed';
    if (this.upgradeConnectTimer !== null) clearTimeout(this.upgradeConnectTimer);
    if (this.connectTimer !== null) clearTimeout(this.connectTimer);
    this.connectTimer = null;
    if (this.pc !== null) {
      this.pc.close();
      this.pc = null;
    }
    if (this.restartTimeout !== null) {
      clearTimeout(this.restartTimeout);
      this.restartTimeout = null;
    }
    if (this.transportStableTimer !== null) {
      clearTimeout(this.transportStableTimer);
      this.transportStableTimer = null;
    }
    this.sessionUrl = null;
    this.offerData = null;
    this._sessionUUID = null;
    this.queuedCandidates = [];
    if (staleSessionUrl) {
      fetch(staleSessionUrl, { method: 'DELETE', keepalive: true }).catch(() => {});
    }
  }

  static #limitBandwidth(sdp, bitrate) {
    if (!bitrate || parseInt(bitrate) <= 0) return sdp;
    const lines = sdp.split('\r\n');
    let videoIndex = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('m=video')) {
        videoIndex = i;
        break;
      }
    }
    if (videoIndex !== -1) {
      lines.splice(videoIndex + 1, 0, `b=AS:${bitrate}`);
      playbackDebugLog(`[SDP] Added bandwidth limit b=AS:${bitrate}`);
    }
    return lines.join('\r\n');
  }

  static #linkToIceServers(links) {
    return (links !== null) ? links.split(', ').map((link) => {
      const m = link.match(/^<(.+?)>; rel="ice-server"(; username="(.*?)"; credential="(.*?)"; credential-type="password")?/i);
      const ret = { urls: [m[1]] };
      if (m[3] !== undefined) {
        ret.username = JSON.parse(`"${m[3]}"`);
        ret.credential = JSON.parse(`"${m[4]}"`);
        ret.credentialType = 'password';
      }
      return ret;
    }) : [];
  }

  static #parseOffer(sdp) {
    const ret = { iceUfrag: '', icePwd: '', medias: [] };
    for (const line of sdp.split('\r\n')) {
      if (line.startsWith('m=')) {
        ret.medias.push(line.slice('m='.length));
      } else if (ret.iceUfrag === '' && line.startsWith('a=ice-ufrag:')) {
        ret.iceUfrag = line.slice('a=ice-ufrag:'.length);
      } else if (ret.icePwd === '' && line.startsWith('a=ice-pwd:')) {
        ret.icePwd = line.slice('a=ice-pwd:'.length);
      }
    }
    return ret;
  }

  static #generateSdpFragment(od, candidates) {
    let frag = `a=ice-ufrag:${od.iceUfrag}\r\n` + `a=ice-pwd:${od.icePwd}\r\n`;
    for (const candidate of candidates) {
      frag += `m=${od.medias[candidate.sdpMLineIndex]}\r\na=mid:${candidate.sdpMLineIndex}\r\na=${candidate.candidate}\r\n`;
    }
    return frag;
  }

  #handleError(err) {
    const httpStatus = (err && typeof err === 'object' && typeof err.httpStatus === 'number')
      ? err.httpStatus : undefined;
    const message = (err && typeof err === 'object' && err.message) ? err.message : String(err);
    if (this.state === 'running') {
      clearTimeout(this.upgradeConnectTimer);
      if (this.connectTimer !== null) clearTimeout(this.connectTimer);
      this.connectTimer = null;
      // Refresh discovery after a failed session, even when cached STUN
      // configuration was still within its normal lifetime.
      iceServerCache.delete(this.iceServerCacheKey);
      if (this.conf.rememberTransport && !httpStatus) rememberIceTransport(this.conf.url, null);
      // Alternate transports when a session cannot connect: UDP failure ->
      // TCP (when the edge advertises a TCP listener), TCP failure -> UDP.
      // Bounded by MAX_TRANSPORT_SWITCHES so two dead transports cannot flap
      // forever; after the budget, keep retrying the current one. A transport
      // that stays connected for TRANSPORT_STABLE_RESET_MS clears the budget.
      if (this.transportStableTimer !== null) {
        clearTimeout(this.transportStableTimer);
        this.transportStableTimer = null;
      }
      if (this.conf.transportTrial === 'tcp') {
        // Never turn a TCP trial into a duplicate UDP session.
        this.close();
        if ((httpStatus === 401 || httpStatus === 403) && this.conf.onUnauthorized) this.conf.onUnauthorized(message);
        else this.conf.onError?.(message, httpStatus);
        return;
      }
      const rolledBack = !this.conf.transportTrial && httpStatus !== 401 && httpStatus !== 403 &&
        this.conf.onTransportFailure?.();
      if (rolledBack) {
        console.warn('[ICE] upgrade transport failed; reconnecting on the previous layer');
      } else if (this.layerIcePreference) {
        const preferredTcp = this.layerIcePreference === 'tcp';
        const fallbackAdvertised = preferredTcp ? this.lastAnswerHasUdp : this.lastAnswerHasTcp;
        if (this.forceTcp === preferredTcp && fallbackAdvertised && this.canSwitchTransport()) {
          this.transportSwitchCount++;
          this.forceTcp = !preferredTcp;
          if (this.forceTcp) this.tcpFallbackAttempted = true;
          console.warn(`[ICE] layer-preferred ${this.layerIcePreference.toUpperCase()} failed; retrying over ${this.forceTcp ? 'TCP' : 'UDP'}`);
        } else if (this.forceTcp === preferredTcp) {
          this.forceTcp = preferredTcp;
        }
        // When already on the fallback transport, keep it instead of
        // flapping between two paths that both failed to connect.
      } else if (this.forceTcp) {
        if (this.canSwitchTransport()) {
          this.transportSwitchCount++;
          this.forceTcp = false;
          console.warn('[ICE] TCP session failed to connect; reverting to UDP');
        } else {
          console.warn('[ICE] transport switch limit reached; retrying TCP');
        }
      } else if (!this.conf.transportTrial && this.lastAnswerHasTcp === true) {
        if (this.canSwitchTransport()) {
          this.transportSwitchCount++;
          this.forceTcp = true;
          this.tcpFallbackAttempted = true;
          console.warn('[ICE] UDP session failed to connect; retrying over TCP');
        } else {
          console.warn('[ICE] transport switch limit reached; retrying UDP');
        }
      }
      this.state = 'restarting';
      this.conf.onSessionEnd?.(this.sessionId);
      const staleSessionUrl = this.sessionUrl;
      if (this.pc !== null) {
        this.pc.close();
        this.pc = null;
      }
      this.offerData = null;
      this.sessionUrl = null;
      this._sessionUUID = null;
      this.queuedCandidates = [];
      if (staleSessionUrl) {
        fetch(staleSessionUrl, { method: 'DELETE', keepalive: true }).catch(() => {});
      }
      // Auth rejected (expired/invalid playback token): retrying this same URL
      // would just spin against a 401. Stop the internal loop and hand control
      // to the caller, which can re-mint a fresh token / re-resolve the play
      // decision and start a new reader. See main.js's onUnauthorized.
      if ((httpStatus === 401 || httpStatus === 403) && this.conf.onUnauthorized !== undefined) {
        this.state = 'failed';
        this.conf.onUnauthorized(message);
        return;
      }
      // 404 = the path no longer exists (publisher stopped). Ride out a short
      // reconnect for a few attempts, then stop instead of reconnecting
      // forever; a new play request (which builds a fresh reader) starts it
      // again. A successful WHEP POST resets notFoundAttempts in #sendOffer.
      if (httpStatus === 404) {
        this.notFoundAttempts++;
        if (this.notFoundAttempts >= STREAM_GONE_MAX_404) {
          this.state = 'failed';
          if (this.conf.onError !== undefined) {
            this.conf.onError(message, httpStatus);
          }
          if (this.conf.onStreamUnavailable !== undefined) {
            this.conf.onStreamUnavailable(message);
          }
          return;
        }
      }
      // Jittered, same reasoning as MMXControlClient's reconnect above: a
      // mass Edge disconnect must not make every reader retry in lockstep.
      this.restartTimeout = window.setTimeout(() => {
        this.restartTimeout = null;
        this.state = 'running';
        this.#start();
      }, jitteredDelay(this.retryPause));
      if (this.conf.onError !== undefined) {
        this.conf.onError(`${message}, retrying in some seconds`, httpStatus);
      }
    } else if (this.state === 'getting_codecs') {
      this.state = 'failed';
      if (this.conf.onError !== undefined) {
        this.conf.onError(message, httpStatus);
      }
    }
  }

  #getNonAdvertisedCodecs() {
    this.state = 'running';
    this.#start();
  }

  #start() {
    this.timingAttempt++;
    this.timingPatchCount = 0;
    this.timedDtlsTransports = new WeakSet();
    this.#timing('attempt-start', this.forceTcp ? 'transport=tcp' : 'transport=udp');
    this.#requestICEServers()
      .then((iceServers) => this.#setupPeerConnection(iceServers))
      .then((offer) => this.#sendOffer(offer))
      .then((answer) => this.#setAnswer(answer))
      .then(() => {
          // close() only flips this.state; it can't cancel a promise chain
          // already in flight. Without this check, a stale reader whose
          // negotiation finishes *after* the user switched to a new URL
          // and started a new session would still fire onConnected here,
          // spinning up a control client for a session that's already
          // gone (and that nothing will ever clean up — an endless,
          // silently-failing WS reconnect loop against a dead session_id).
          if (this.state !== 'running') return;
          if (this.pendingLayerAfterTransportSwitch?.trial && this.pc?.connectionState !== 'connected') {
              this.upgradeConnectTimer = window.setTimeout(() => {
                  this.#handleError('upgrade ICE handshake timed out');
              }, 8000);
          } else if (this.pc?.connectionState !== 'connected') {
              if (this.connectTimer !== null) clearTimeout(this.connectTimer);
              this.connectTimer = window.setTimeout(() => {
                  this.connectTimer = null;
                  if (this.state !== 'running' || this.pc?.connectionState === 'connected') return;
                  this.#handleError('peer connection timed out');
              }, WHEP_CONNECT_TIMEOUT_MS);
          }
          if (this.conf.onConnected) this.conf.onConnected();
      })
      .catch((err) => {
        console.error(err);
        this.#handleError(err);
      });
  }

  #timing(name, extra = '', since = '') {
    if (this.state !== 'running') return;
    try {
      this.conf.onTiming?.(name, extra, since, this.timingAttempt);
    } catch { /* Diagnostics must never interrupt playback. */ }
  }

  #observeDtlsTransports() {
    if (!this.conf.onTiming) return;
    const pc = this.pc;
    for (const transceiver of pc.getTransceivers()) {
      const transport = transceiver.receiver?.transport;
      if (!transport || this.timedDtlsTransports.has(transport)) continue;
      this.timedDtlsTransports.add(transport);
      const name = 'dtls-' + transceiver.receiver.track.kind;
      const report = () => {
        if (this.pc !== pc) return;
        this.#timing(name + '-' + transport.state, '',
          transport.state === 'connected' ? name + '-connecting' : '');
      };
      transport.addEventListener('statechange', report);
      report();
    }
  }

  #authHeader() {
    if (this.conf.user) return {'Authorization': `Basic ${btoa(`${this.conf.user}:${this.conf.pass}`)}`};
    if (this.conf.token) return {'Authorization': `Bearer ${this.conf.token}`};
    return {};
  }

  #requestICEServers() {
    if (this.conf.platform) {
      this.#timing('options-ready', 'source=platform');
      return Promise.resolve([{ urls: PLATFORM_STUN_URL }]);
    }
    this.#timing('options-start');
    const endpoint = new URL(this.conf.url, globalThis.location?.href);
    const auth = this.#authHeader();
    this.iceServerCacheKey = JSON.stringify([endpoint.origin, endpoint.pathname, auth]);
    const cached = iceServerCache.get(this.iceServerCacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      this.#timing('options-cache-hit', `age=${Date.now() - cached.createdAt}ms`);
      this.#timing('options-ready', 'source=cache', 'options-start');
      return Promise.resolve(cached.servers.map(server => ({ ...server, urls: [...server.urls] })));
    }
    iceServerCache.delete(this.iceServerCacheKey);
    return fetch(this.conf.url, {
      method: 'OPTIONS',
      headers: auth,
    }).then((res) => {
      this.#timing('options-ready', `source=network status=${res.status}`, 'options-start');
      const servers = MediaMTXWebRTCReader.#linkToIceServers(res.headers.get('Link'));
      // Signed playback URLs change between plays. Reuse only public STUN
      // discovery for the same endpoint and HTTP auth identity. TURN
      // credentials and unsuccessful responses always need fresh discovery.
      const cacheControl = res.headers.get('Cache-Control') || '';
      const publicStunOnly = servers.every(server =>
        !server.username && !server.credential && server.urls.every(url => /^stuns?:/i.test(url)));
      const maxAge = cacheControl.match(/(?:^|,)\s*max-age=(\d+)/i);
      const ttl = maxAge ? Math.min(ICE_SERVER_CACHE_TTL_MS, Number(maxAge[1]) * 1000) : ICE_SERVER_CACHE_TTL_MS;
      if (res.status >= 200 && res.status < 300 && publicStunOnly &&
          !/\bno-store\b|\bno-cache\b/i.test(cacheControl) && ttl > 0) {
        const now = Date.now();
        if (iceServerCache.size >= 32) iceServerCache.delete(iceServerCache.keys().next().value);
        iceServerCache.set(this.iceServerCacheKey, {
          servers, createdAt: now, expiresAt: now + ttl,
        });
      }
      // Diagnostic only: ICE gathering/connectivity is the biggest remaining
      // startup cost (see the Startup logs), and a TURN/relay candidate can
      // add several round trips. Log what ppcenter actually returned before
      // ICECandidate() gathering starts, so a slow connect can be attributed.
      try {
        const urls = servers.flatMap((s) => s.urls || []);
        const stun = urls.filter((u) => /^stuns?:/i.test(u)).length;
        const turn = urls.filter((u) => /^turns?:/i.test(u)).length;
        playbackDebugLog(`[ICE] servers: ${servers.length} total (${stun} stun, ${turn} turn)` +
          (urls.length ? ` urls=${urls.join(',')}` : ' (none)'));
      } catch (e) { /* never let diagnostics break ICE setup */ }
      return servers;
    });
  }

  #setupPeerConnection(iceServers) {
    if (this.state !== 'running') throw new Error('closed');

    this.pc = new RTCPeerConnection({
      iceServers,
      sdpSemantics: 'unified-plan',
      // Opt-in ONLY. Enabling encodedInsertableStreams makes Chrome route every
      // inbound encoded frame through a transform insertion point - and if the
      // caller never calls receiver.createEncodedStreams() and pumps
      // readable->writable, the frames are held there forever: they are
      // received and assembled but never reach the decoder, so framesDecoded
      // stays 0 and the <video> shows nothing (confirmed live 2026-09-24: the
      // race path enabled this but never consumed it, and manually pumping the
      // stream in the console immediately unfroze decode). So only turn it on
      // when a consumer WILL attach - i.e. the direct path, which reads the OBS
      // abs-timestamp SEI via sei-timestamp.mjs (attachSeiTimestampReader ->
      // createEncodedStreams). The race path leaves it off and decodes normally.
      encodedInsertableStreams: this.conf.insertableStreams === true,
    });
    this.#timing('pc-created', '', 'options-ready');

    const direction = 'recvonly';
    const videoTransceiver = this.pc.addTransceiver('video', { direction });
    this.pc.addTransceiver('audio', { direction });
    this.#preferVideoCodec(videoTransceiver);

    this.pc.onicecandidate = (evt) => this.#onLocalCandidate(evt);
    // ICE connectivity is known before DTLS finishes; the RTT fallback can
    // therefore restart over TCP before paying the UDP DTLS handshake.
    this.pc.oniceconnectionstatechange = () => {
      const state = this.pc ? this.pc.iceConnectionState : '';
      this.#timing('ice-' + state, '',
        state === 'connected' || state === 'completed' ? 'ice-checking' : '');
      if ((state === 'connected' || state === 'completed') &&
          typeof this.conf.onICEConnected === 'function') {
        try { this.conf.onICEConnected(this.pc); } catch (e) { /* ignore */ }
      }
    };
    this.pc.onicegatheringstatechange = () => {
      const state = this.pc ? this.pc.iceGatheringState : '';
      this.#timing('gathering-' + state, '', state === 'complete' ? 'gathering-gathering' : '');
    };
    const pc = this.pc;
    pc.onconnectionstatechange = () => {
      if (this.pc === pc) this.#onConnectionState();
    };
    this.pc.ontrack = (evt) => this.#onTrack(evt);

    this.#timing('offer-start');
    return this.pc.createOffer()
      .then((offer) => {
        this.#timing('offer-ready', '', 'offer-start');
        let sdp = offer.sdp;
        if (this.conf.maxBitrate) {
            sdp = MediaMTXWebRTCReader.#limitBandwidth(sdp, this.conf.maxBitrate);
        }
        const lines = sdp.split('\r\n').filter(l => 
          !l.toLowerCase().startsWith('a=rid:') && 
          !l.toLowerCase().startsWith('a=simulcast:')
        );
        sdp = lines.join('\r\n');

        this.offerData = MediaMTXWebRTCReader.#parseOffer(sdp);
        const modifiedOffer = new RTCSessionDescription({ type: 'offer', sdp: sdp });
        this.#timing('local-description-start');
        return this.pc.setLocalDescription(modifiedOffer).then(() => {
          this.#timing('local-description-ready', '', 'local-description-start');
          this.#observeDtlsTransports();
          return sdp;
        });
      });
  }

  // Force the requested codec to lead the video offer. Without this a HEVC
  // path is rejected by mmx with "requires H265 video (offer m-lines:
  // audio:port=9,sendrecv)" because Chrome's default offer lists H264/VP8
  // only, even when H265 receive is available.
  #preferVideoCodec(transceiver) {
    const want = String(this.conf.videoCodec || '').toLowerCase();
    if (want !== 'h264' && want !== 'hevc') return;
    if (!transceiver || typeof transceiver.setCodecPreferences !== 'function') return;
    const caps = (typeof RTCRtpReceiver !== 'undefined' && RTCRtpReceiver.getCapabilities?.('video')) ||
      (typeof RTCRtpSender !== 'undefined' && RTCRtpSender.getCapabilities?.('video')) || null;
    const codecs = caps?.codecs || [];
    if (codecs.length === 0) return;
    const match = codecs.find((c) => want === 'hevc'
      ? /h265|hevc/i.test(c.mimeType)
      : /h264/i.test(c.mimeType));
    if (!match) return;
    try {
      transceiver.setCodecPreferences([match, ...codecs.filter((c) => c !== match)]);
    } catch {
      // Browser rejected the preference list; keep its default order.
    }
  }

  #sendOffer(offer) {
    if (this.state !== 'running') throw new Error('closed');
    this.#timing('post-start');
    return fetch(this.conf.url, {
      method: 'POST',
      headers: { ...this.#authHeader(), 'Content-Type': 'application/sdp' },
      body: offer,
    }).then((res) => {
      this.#timing('post-headers', `status=${res.status}`, 'post-start');
      if (res.status !== 201) return res.text().then(body => {
        const err = new Error(`bad status code ${res.status}: ${body}`);
        err.httpStatus = res.status;
        throw err;
      });
      // The path exists again (or still does): restart the 404 budget so a
      // brief publisher reconnect does not count towards giving up.
      this.notFoundAttempts = 0;
      const location = res.headers.get('location');
      if (!location) throw new Error("Missing Location header in response");
      const sessionUrl = new URL(location, this.conf.url).toString();
      if (this.state === 'closed') {
        // A race loser can be closed before its POST allocates a session.
        fetch(sessionUrl, { method: 'DELETE', keepalive: true }).catch(() => {});
        return;
      }
      
      // Extract session UUID from ID header (for WS control channel)
      const sessionUUID = res.headers.get('id') || res.headers.get('ID');
      if (sessionUUID) {
        this._sessionUUID = sessionUUID;
        playbackDebugLog(`[WHEP] Session UUID: ${sessionUUID}`);
      }
      
      this.sessionUrl = sessionUrl;
      
      if (this.queuedCandidates.length > 0) {
        this.#sendLocalCandidates(this.queuedCandidates);
        this.queuedCandidates = [];
      }
      return res.text().then((answer) => {
        this.#timing('answer-received', '', 'post-start');
        return answer;
      });
    });
  }

  #setAnswer(answer) {
    if (this.state !== 'running') throw new Error('closed');
    const original = String(answer || '');
    // Remember whether the edge offered a TCP listener, even though we strip
    // it for the normal UDP-preferred session. The connect-time RTT check
    // uses this to decide whether a TCP retry is possible.
    const { tcp, udp } = sdpCandidateCounts(original);
    this.lastAnswerHasTcp = tcp > 0;
    this.lastAnswerHasUdp = udp > 0;

    if ((this.layerIcePreference === 'tcp' && !this.lastAnswerHasTcp) ||
        (this.layerIcePreference === 'udp' && !this.lastAnswerHasUdp)) {
      throw new Error(`Edge did not advertise ${this.layerIcePreference.toUpperCase()} ICE for this layer`);
    }

    let sdp;
    if (this.forceTcp) {
      sdp = tcpOnlySdp(original, 'ICE');
      if (!sdpHasTcp(sdp)) {
        if (this.conf.transportTrial === 'tcp') throw new Error('Edge did not advertise TCP ICE');
        // The edge did not advertise TCP after all; keep UDP rather than
        // leaving ICE with no remote candidates.
        console.warn('[ICE] TCP requested but the answer has no TCP candidate; keeping UDP');
        this.forceTcp = false;
        sdp = preferUdpSdp(original, 'ICE');
      }
    } else {
      sdp = preferUdpSdp(original, 'ICE');
      if (!this.lastAnswerHasUdp && this.lastAnswerHasTcp) this.forceTcp = true;
    }
    this.#timing('remote-description-start');
    return this.pc.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp })).then(() => {
      this.#timing('remote-description-ready', '', 'remote-description-start');
      this.#observeDtlsTransports();
    });
  }

  canSwitchTransport() {
    return this.transportSwitchCount < MAX_TRANSPORT_SWITCHES;
  }

  // Re-negotiate this same WHEP session over the edge's TCP listener. It
  // closes the current PC and reuses this reader, so a mid-session call is a
  // brief reconnect of the existing player. The caller decides when to switch.
  restartWithTcp() {
    return this.restartWithTransport('tcp');
  }

  restartWithTransport(transport, height = 0) {
    const tcp = transport === 'tcp';
    if (this.connectTimer !== null) clearTimeout(this.connectTimer);
    this.connectTimer = null;
    if (this.state !== 'running' || (!height && this.layerIcePreference)) return false;
    if (height) this.layerIcePreference = transport;
    if (this.forceTcp === tcp) return false;
    if (!height && !(tcp ? this.lastAnswerHasTcp : this.lastAnswerHasUdp)) return false;
    if (!height && !this.canSwitchTransport()) {
      console.warn('[ICE] transport switch limit reached; keeping the current transport');
      return false;
    }
    if (height) {
      const url = new URL(this.conf.url, globalThis.location?.href);
      url.searchParams.set('initialHeight', String(height));
      this.conf.url = url.toString();
    }
    // An ABR layer change is already rate-limited by its own state machine.
    // Do not spend the failure-retry budget on these intentional switches.
    if (height) this.transportSwitchCount = 0;
    else this.transportSwitchCount++;
    this.forceTcp = tcp;
    if (tcp) this.tcpFallbackAttempted = true;
    if (this.transportStableTimer !== null) {
      clearTimeout(this.transportStableTimer);
      this.transportStableTimer = null;
    }
    console.warn(`[ICE] re-negotiating this WHEP session over ${transport.toUpperCase()}`);
    this.state = 'restarting';
    const detachResult = this.conf.onSessionEnd?.(this.sessionId, true);
    const finishRestart = () => {
      if (this.state !== 'restarting') return;
      const staleSessionUrl = this.sessionUrl;
      if (this.pc !== null) {
        this.pc.close();
        this.pc = null;
      }
      this.offerData = null;
      this.sessionUrl = null;
      this._sessionUUID = null;
      this.queuedCandidates = [];
      if (staleSessionUrl) {
        fetch(staleSessionUrl, { method: 'DELETE', keepalive: true }).catch(() => {});
      }
      if (this.restartTimeout !== null) {
        clearTimeout(this.restartTimeout);
        this.restartTimeout = null;
      }
      this.restartTimeout = window.setTimeout(() => {
        this.restartTimeout = null;
        if (this.state !== 'restarting') return;
        this.state = 'running';
        this.#start();
      }, 0);
    };
    if (detachResult && typeof detachResult.then === 'function') {
      Promise.resolve(detachResult).then(finishRestart, finishRestart);
    } else {
      finishRestart();
    }
    return true;
  }

  #onLocalCandidate(evt) {
    if (this.state !== 'running') return;
    if (evt.candidate !== null) {
      this.#timing('candidate-' + (evt.candidate.type || 'unknown'),
        `protocol=${evt.candidate.protocol || 'unknown'}`, 'local-description-start');
      // Local TCP candidates are still sent: they are only pairable when the
      // answer had no UDP candidate and its TCP candidates were kept.
      if (this.sessionUrl === null) {
        this.queuedCandidates.push(evt.candidate);
      } else {
        this.#sendLocalCandidates([evt.candidate]);
      }
    }
  }

  #sendLocalCandidates(candidates) {
    const name = 'candidate-patch' + ++this.timingPatchCount;
    this.#timing(name + '-start', `count=${candidates.length}`);
    fetch(this.sessionUrl, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/trickle-ice-sdpfrag', 'If-Match': '*' },
      body: MediaMTXWebRTCReader.#generateSdpFragment(this.offerData, candidates),
    }).then((res) => {
        this.#timing(name + '-response', `status=${res.status}`, name + '-start');
    }).catch((err) => {
        console.warn("Candidate patch failed:", err);
    });
  }

  #onConnectionState() {
    if (this.state !== 'running') return;
    this.#timing('pc-' + this.pc.connectionState, '',
      this.pc.connectionState === 'connected' ? 'remote-description-ready' : '');
    this.#observeDtlsTransports();
    if (this.pc.connectionState === 'connected') {
      clearTimeout(this.upgradeConnectTimer);
      if (this.connectTimer !== null) clearTimeout(this.connectTimer);
      this.connectTimer = null;
      // This transport just worked; make the next connection start with it.
      // forceTcp matches the SDP actually applied by #setAnswer (the answer
      // with no TCP sets it back to false).
      if (this.conf.rememberTransport) {
        const transport = this.forceTcp ? 'tcp' : 'udp';
        if (readRememberedIceTransport(this.conf.url) !== transport) rememberIceTransport(this.conf.url, transport);
      }
      // Only a connection that stays up resets the transport-switch budget;
      // connect/fail flapping must not re-enable an unbounded UDP/TCP loop.
      if (this.transportStableTimer !== null) {
        clearTimeout(this.transportStableTimer);
      }
      this.transportStableTimer = window.setTimeout(() => {
        this.transportStableTimer = null;
        if (this.state === 'running' && this.pc &&
            this.pc.connectionState === 'connected') {
          this.transportSwitchCount = 0;
        }
      }, TRANSPORT_STABLE_RESET_MS);
      this.conf.onPeerConnected?.(this.pc);
    }
    if (this.pc.connectionState === 'failed' || this.pc.connectionState === 'closed') {
      this.#handleError('peer connection closed');
    }
  }

  #onTrack(evt) {
    if (this.state !== 'running') return;
    this.#timing('track-' + evt.track.kind);
    this.#observeDtlsTransports();
    if (this.conf.onTrack !== undefined) this.conf.onTrack(evt);
  }
}



exports["MMXControlClient"] = MMXControlClient;
exports["MediaMTXWebRTCReader"] = MediaMTXWebRTCReader;
exports["readRememberedIceTransport"] = readRememberedIceTransport;
exports["rememberIceTransport"] = rememberIceTransport;
exports["ABR_REASON_AUTO_BANDWIDTH"] = ABR_REASON_AUTO_BANDWIDTH;
exports["jitteredDelay"] = jitteredDelay;
};

__modules["/abr-engine.mjs"] = function (module, exports, __require) {

// Client-side ABR. After stable playback, try the next video layer on
// the existing WebRTC session and keep it if media stays healthy.
const ABR_CFG = {
    WARMUP_MS: 60000,
    LAYER_SETTLE_MS: 4000,
    PENDING_TIMEOUT_MS: 8000,

    LOSS_UPGRADE_PCT: 0.3,
    LOSS_DOWNGRADE_PCT: 1,
    TCP_BUFFER_GROWTH_MS: 50,
    RTT_STABLE_FACTOR: 1.30,
    RTT_DOWNGRADE_FACTOR: 2,
    RTT_DOWNGRADE_MARGIN_MS: 120,
    RTT_STABLE_MIN_MS: 20,
    RTT_WINDOW_SAMPLES: 10,
    // Never try a higher quality layer (including audio -> lowest video) on a
    // link whose measured RTT is already this high: the switch itself and the
    // larger keyframes will only add latency and stalls.
    RTT_UPGRADE_BLOCK_MS: 800,
    // A high RTT sample also latches upgrades off briefly, so a switch that
    // was already pending cannot slip an upgrade in on the first low sample
    // while the stat panel still shows the high media RTT.
    RTT_UPGRADE_LATCH_MS: 5000,
    FPS_LOW_RATIO: 0.75,
    FPS_DOWNGRADE_THRESHOLD: 24,
    FPS_DOWNGRADE_SECONDS: 3,
    HEAVY_STALL_SECONDS: 5,
    SOURCE_FPS_MIN: 10,
    // Receiving video bytes but decoding no frames at all is a hard decode
    // stall (same threshold as StallWatchdog). It must count as bad media, or
    // ABR holds while the watchdog tears the whole session down.
    GOOD_MEDIA_CONFIRMATIONS: 5,
    // The browser's framesPerSecond is the decoded FPS shown in Stats.
    // Compare it with a short average of the source's received-frame rate.
    UPGRADE_FPS_TOLERANCE: 4,
    UPGRADE_TRIAL_FPS_TOLERANCE: 2,
    SOURCE_FPS_WINDOW_SECONDS: 5,
    UPGRADE_STABLE_MS: 25000,
    UPGRADE_TRIAL_MS: 15000,
    ULTRA_HD_UPGRADE_STABLE_MS: 120000,
    ULTRA_HD_UPGRADE_MIN_FPS: 28,

    UPGRADE_BACKOFF_MS: 90000,
    UPGRADE_BACKOFF_MAX_MS: 600000,

    // Audio-only is the tier below the lowest video layer. Once there,
    // require this much continuously healthy audio before trying video again.
    AUDIO_ONLY_RECOVERY_MS: 25000,
};

function abrNow() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}

class ABREngine {
    constructor() {
        this.isAutoMode = true;
        this.currentTrackId = null;
        // Layer the user (or the engine) asked for but the server hasn't
        // confirmed yet. currentTrackId deliberately stays on the old layer
        // until LAYER_SWITCHED arrives, so selectedTrackId() can show the
        // target while it is in flight.
        this.pendingTrackId = null;
        this.pendingSince = 0;

        this.audioTrackId = null;
        this.videoTrackIds = [];
        this.trackRegistry = {};
        // True only when the ABR engine itself parked on the audio track.
        // A user-paused video also sets currentTrackId to audioTrackId (see
        // updateMediaState), but must not be auto-resumed by ABR.
        this.audioOnlyAuto = false;
        this.audioHealthySince = null;
        // 0 = unlimited; set from the Battery Status API (e.g. 720 on low
        // battery) and intentionally preserved across reset().
        this.maxLayerHeight = 0;
        this.hiddenSince = null;

        this.reset();
    }

    reset() {
        this.upgradeTrial = null;
        this.pendingTrackId = null;
        this.pendingSince = 0;
        this.startedAt = abrNow();
        this.layerSettledAt = this.startedAt;
        this.rttWindow = [];
        this.candidatePairId = null;
        this.lastSampleAt = null;
        this.arrivalFps = 0;
        // Highest/last known source frame rate. Kept across layer switches so a
        // throttled link cannot redefine "healthy" to its own degraded rate.
        this.sourceFpsReference = 0;
        this.nominalSourceFps = 0;
        this.upgradeBackoffUntil = 0;
        this.upgradeBackoffMs = ABR_CFG.UPGRADE_BACKOFF_MS;
        this.stableSince = null;
        this.audioOnlyAuto = false;
        this.audioHealthySince = null;
        this.rttBlockedUntil = 0;
        this.lastDecision = 'idle';
        this.lastReason = '';
        this.resetCounters();
    }

    resetCounters() {
        this.goodMediaStreak = 0;
        this.lowFpsSeconds = 0;
        this.severeSeconds = 0;
        this.previousJitterMs = null;
        this.bufferGrowthSamples = 0;
        this.resetSourceFpsWindow();
        this.resetSustainedFpsWindow();
    }

    resetSourceFpsWindow() {
        this.sourceFpsWindow = [];
        this.sourceWindowSeconds = 0;
        this.sourceFpsAverage = null;
    }

    resetSustainedFpsWindow() {
        this.sustainedFpsWindow = [];
        this.sustainedFpsSeconds = 0;
        this.sustainedFpsFrames = 0;
    }

    recordSustainedFps(now, seconds, fps) {
        if (!(seconds > 0) || !Number.isFinite(fps) || fps <= 0) return;
        const frames = fps * seconds;
        this.sustainedFpsWindow.push({ at: now, seconds, frames });
        this.sustainedFpsSeconds += seconds;
        this.sustainedFpsFrames += frames;
        while (this.sustainedFpsWindow.length > 1 &&
            now - this.sustainedFpsWindow[0].at >= ABR_CFG.ULTRA_HD_UPGRADE_STABLE_MS) {
            const expired = this.sustainedFpsWindow.shift();
            this.sustainedFpsSeconds -= expired.seconds;
            this.sustainedFpsFrames -= expired.frames;
        }
    }

    sustainedFpsAverage() {
        return this.sustainedFpsSeconds > 0
            ? this.sustainedFpsFrames / this.sustainedFpsSeconds : null;
    }

    observeSourceFps(sourceFps, sampleSeconds) {
        this.sourceFpsWindow.push({
            seconds: sampleSeconds,
            frames: sourceFps * sampleSeconds,
        });
        this.sourceWindowSeconds += sampleSeconds;
        while (this.sourceWindowSeconds > ABR_CFG.SOURCE_FPS_WINDOW_SECONDS &&
            this.sourceFpsWindow.length > 1) {
            this.sourceWindowSeconds -= this.sourceFpsWindow.shift().seconds;
        }
        this.sourceFpsAverage = this.sourceFpsWindow.reduce(
            (total, sample) => total + sample.frames, 0) / this.sourceWindowSeconds;
        this.sourceFpsReference = Math.max(this.sourceFpsReference, this.sourceFpsAverage);
    }

    setPageHidden(hidden) {
        const now = abrNow();
        if (hidden) {
            this.hiddenSince ??= now;
            this.resetCounters();
            this.audioHealthySince = null;
            this.resetSourceFpsWindow();
            return;
        }
        if (this.hiddenSince === null) return;
        if (this.stableSince !== null) {
            this.stableSince += now - Math.max(this.hiddenSince, this.stableSince);
        }
        if (this.upgradeTrial?.confirmedAt != null) {
            this.upgradeTrial.confirmedAt += now - Math.max(this.hiddenSince, this.upgradeTrial.confirmedAt);
        }
        if (this.pendingTrackId !== null) this.pendingSince += now - Math.max(this.hiddenSince, this.pendingSince);
        this.hiddenSince = null;
    }

    beginSession() {
        const { upgradeBackoffUntil, upgradeBackoffMs } = this;
        this.reset();
        this.upgradeBackoffUntil = upgradeBackoffUntil;
        this.upgradeBackoffMs = upgradeBackoffMs;
        this.currentTrackId = null;
        this.videoTrackIds = [];
        this.audioTrackId = null;
        this.trackRegistry = {};
    }

    // currentVideoWidth is used only to guess the starting layer when the
    // server hasn't told us which one is active.
    setTracks(tracks, activeId, currentVideoWidth = 0) {
        const previousLadder = this.videoTrackIds.join(',');
        const previousActive = this.currentTrackId;
        this.trackRegistry = {};
        this.videoTrackIds = [];
        this.audioTrackId = null;

        const videos = tracks.filter(t => t.type === 'video');
        tracks.forEach(t => { this.trackRegistry[t.id] = t; });

        // Video layers sorted by bitrate ascending (Low -> High)
        this.videoTrackIds = [...videos]
            .sort((a, b) => (a.bitrate || 0) - (b.bitrate || 0))
            .map(t => t.id);

        // A changed ladder (publisher restarted with different layers) makes
        // previously measured per-track costs meaningless.
        if (previousLadder !== this.videoTrackIds.join(',')) {
            this.upgradeTrial = null;
            this.stableSince = null;
            this.resetCounters();
        }

        const audioT = tracks.find(t => t.type === 'audio');
        if (audioT) {
            this.audioTrackId = audioT.id;
        }

        // Note that setTracks runs on every TRACKS_INFO, not just the first:
        // mmx resends it whenever track metadata changes (e.g. once it parses
        // each layer's real SPS, see SetTrackDimensions in
        // track_selector.go). activeId is always the layer actually playing,
        // so adopting it here stays correct even mid manual switch - the
        // not-yet-confirmed pick lives in pendingTrackId instead.
        if (activeId !== undefined && activeId !== null) {
            this.currentTrackId = activeId;
        } else if (this.videoTrackIds.length > 0) {

            let matchedId = null;
            // Try to match a track using the real width of the current video element
            if (currentVideoWidth > 0) {
                // Width/height may be swapped in portrait; match either
                const match = videos.find(t => t.width === currentVideoWidth || t.height === currentVideoWidth);
                if (match) matchedId = match.id;
            }

            if (matchedId !== null) {
                // Adopt the size actually on screen even when currentTrackId is
                // non-null: after a WHEP reconnect the server may not send an
                // active id yet, and keeping the previous session's id left ABR
                // believing it was already on the low layer (so it never
                // downgraded a restarted 720p stream to 360p on 3G).
                this.currentTrackId = matchedId;
                console.log(`[ABR] Initial track detected by real resolution: ID ${this.currentTrackId}`);
            } else if (this.currentTrackId === null) {
                // Fallback: take the last element after sorting (High)
                this.currentTrackId = this.videoTrackIds[this.videoTrackIds.length - 1];
                console.log(`[ABR] Initial track not provided, assuming Highest: ID ${this.currentTrackId}`);
            }
        }

        if (this.pendingTrackId !== null && this.currentTrackId === this.pendingTrackId) {
            this.notifyLayerSwitched(this.currentTrackId);
        } else if (this.currentTrackId !== previousActive && this.pendingTrackId === null) {
            this.notifyLayerSwitched(this.currentTrackId, previousActive);
        }
        if (!previousLadder && this.videoTrackIds.length > 0) this.startedAt = abrNow();

        playbackDebugLog(`[ABR] Tracks loaded. Video IDs (Low->High): ${this.videoTrackIds}, ` +
            `Audio ID: ${this.audioTrackId}, active=${activeId}, videoWidth=${currentVideoWidth}, ` +
            `current=${this.currentTrackId}`);
    }

    notifyManualSwitch(trackId) {
        this.isAutoMode = false;
        this.upgradeTrial = null;
        // Do NOT update currentTrackId here: it's still the *old* layer
        // until the server confirms the switch (notifyLayerSwitched). Record
        // it as pending instead, so the UI can keep showing the user's
        // choice while the switch is in flight.
        this.pendingTrackId = trackId;
        this.pendingSince = abrNow();
        this.resetCounters();
        console.log('[ABR] Manual switch detected. Auto Mode OFF.');
    }

    selectedTrackId() {
        return this.pendingTrackId ?? this.currentTrackId;
    }

    notifyLayerSwitched(trackId, previousActive = this.currentTrackId) {
        if (this.pendingTrackId === null && trackId === previousActive) return;
        const now = abrNow();
        if (this.upgradeTrial) {
            if (trackId === this.upgradeTrial.target) {
                this.upgradeTrial.confirmedAt ??= now;
            } else {
                // The request timed out or was limited by platform policy.
                this.upgradeTrial.rejected = true;
            }
        }
        this.currentTrackId = trackId;
        this.pendingTrackId = null;
        this.pendingSince = 0;
        this.layerSettledAt = now;
        this.stableSince = null;
        this.audioHealthySince = null;
        this.resetCounters();
    }

    // The target layer's first frame is the real completion of a switch; the
    // server ack can precede it by tens of seconds. Restart the settle and
    // observation windows here so the newly rendered layer is not judged on
    // samples taken while it was still missing.
    notifyLayerRendered() {
        const now = abrNow();
        this.layerSettledAt = now;
        this.stableSince = null;
        this.audioHealthySince = null;
        if (this.upgradeTrial && this.upgradeTrial.confirmedAt !== null) {
            this.upgradeTrial.confirmedAt = now;
        }
        this.resetCounters();
    }

    notifyAutoMode(enabled) {
        if (!enabled) this.setAutoMode(false);
    }

    setAutoMode(enabled) {
        this.isAutoMode = enabled;
        if (enabled) {
            this.reset();
        } else {
            this.upgradeTrial = null;
            this.stableSince = null;
            this.resetCounters();
        }
        playbackDebugLog(`[ABR] Auto Mode: ${enabled}`);
    }

    // ── link signals ────────────────────────────────────────────────

    observeRTT(rttMs) {
        if (!(rttMs > 0)) return;
        this.rttWindow.push(rttMs);
        if (this.rttWindow.length > ABR_CFG.RTT_WINDOW_SAMPLES) this.rttWindow.shift();
    }

    rttBaseline() {
        return Math.max(Math.min(...this.rttWindow), ABR_CFG.RTT_STABLE_MIN_MS);
    }

    rttStable(rttMs) {
        return !this.rttWindow.length || !(rttMs > 0) ||
            rttMs <= this.rttBaseline() * ABR_CFG.RTT_STABLE_FACTOR;
    }

    rttCongested(rttMs) {
        if (!this.rttWindow.length) return false;
        const base = this.rttBaseline();
        return rttMs > base * ABR_CFG.RTT_DOWNGRADE_FACTOR &&
            rttMs > base + ABR_CFG.RTT_DOWNGRADE_MARGIN_MS;
    }

    ladderIndex(trackId) {
        return this.videoTrackIds.indexOf(trackId);
    }

    // Short side (the "p" number) of a video layer; 0 when SPS dimensions
    // have not arrived yet.
    trackShortSide(trackId) {
        const track = this.trackRegistry[trackId];
        if (!track) return 0;
        const width = Number(track.width) || 0;
        const height = Number(track.height) || 0;
        if (width <= 0 || height <= 0) return 0;
        return Math.min(width, height);
    }

    needsUltraHdUpgradeGate(target) {
        const current = this.trackShortSide(this.currentTrackId);
        const next = this.trackShortSide(target);
        return current >= 1080 && current < 1440 && next >= 1440;
    }

    // Highest ladder layer whose short side fits the current cap (e.g. 720p
    // under low battery), or null when the cap is unlimited / no layer fits.
    highestAllowedLayer() {
        if (!(this.maxLayerHeight > 0)) return null;
        let best = null;
        let bestShort = 0;
        for (const id of this.videoTrackIds) {
            const shortSide = this.trackShortSide(id);
            if (shortSide > 0 && shortSide <= this.maxLayerHeight &&
                shortSide > bestShort) {
                best = id;
                bestShort = shortSide;
            }
        }
        return best;
    }

    // 0 disables the cap. Kept across reset()/beginSession() so a battery
    // policy survives a reconnect.
    setMaxHeight(height) {
        const next = Math.max(0, Math.round(Number(height) || 0));
        if (next === this.maxLayerHeight) return;
        this.maxLayerHeight = next;
        console.log(`[ABR] Max layer height: ${next > 0 ? `${next}p` : 'unlimited'}`);
    }

    // ── decision ────────────────────────────────────────────────────

    issueSwitch(target, reason, now) {
        if (target === this.currentTrackId && reason !== 'upgrade_rollback') {
            this.lastDecision = 'hold';
            return null;
        }
        const fromIndex = this.ladderIndex(this.currentTrackId);
        const targetIndex = this.ladderIndex(target);
        this.audioOnlyAuto = this.audioTrackId !== null && target === this.audioTrackId;
        this.pendingTrackId = target;
        this.pendingSince = now;
        this.stableSince = null;
        this.resetCounters();
        this.lastDecision = reason !== 'upgrade_rollback' && targetIndex > fromIndex ? 'upgrade' : 'downgrade';
        this.lastReason = reason;
        console.log(`[ABR] ${this.lastDecision}: ${this.currentTrackId} -> ${target} reason=${reason}`);
        return { targetTrackId: target, reason, decision: this.lastDecision };
    }

    backOffUpgrade(now) {
        this.upgradeTrial = null;
        this.upgradeBackoffUntil = now + this.upgradeBackoffMs;
        this.upgradeBackoffMs = this.upgradeBackoffMs === ABR_CFG.UPGRADE_BACKOFF_MS
            ? 180000 : ABR_CFG.UPGRADE_BACKOFF_MAX_MS;
    }

    rollbackUpgrade(now = abrNow()) {
        if (!this.upgradeTrial) return null;
        const previous = this.upgradeTrial.from;
        this.backOffUpgrade(now);
        this.pendingTrackId = null;
        this.pendingSince = 0;
        return this.issueSwitch(previous, 'upgrade_rollback', now);
    }

    // While parked on the audio track, judge recovery from the audio stream:
    // if audio is flowing cleanly and RTT is stable,
    // try that layer as a normal upgrade trial. Failing it rolls back to
    // audio and arms the usual upgrade backoff.
    evaluateAudioOnlyRecovery(s, now) {
        if (!this.audioOnlyAuto) {
            this.audioHealthySince = null;
            return null;
        }
        if (now < this.upgradeBackoffUntil) {
            this.audioHealthySince = null;
            this.lastDecision = 'audio_backoff';
            return null;
        }
        const audioKbps = Math.max(0, Number(s.audioKbps) || 0);
        const audioLossPct = Number.isFinite(s.audioLossPct) ? s.audioLossPct : 0;
        const rttStable = this.rttStable(s.rttMs);
        this.observeRTT(s.rttMs);
        const lowest = this.videoTrackIds[0];
        if (Number(s.rttMs) > ABR_CFG.RTT_UPGRADE_BLOCK_MS ||
            now < this.rttBlockedUntil) {
            this.audioHealthySince = null;
            this.lastDecision = 'audio_rtt_wait';
            return null;
        }
        if (lowest === undefined || audioKbps <= 0 ||
            (s.protocol === 'udp' && audioLossPct > ABR_CFG.LOSS_UPGRADE_PCT) || !rttStable) {
            this.audioHealthySince = null;
            return null;
        }
        this.audioHealthySince ??= now;
        if (now - this.audioHealthySince < ABR_CFG.AUDIO_ONLY_RECOVERY_MS) {
            this.lastDecision = 'audio_recovery_wait';
            return null;
        }
        this.audioHealthySince = null;
        this.upgradeTrial = { from: this.audioTrackId, fromTrack: this.trackRegistry[this.audioTrackId], target: lowest, confirmedAt: null };
        return this.issueSwitch(lowest, 'audio_recover', now);
    }

    // updateStats calls this once per second.
    update(s) {
        if (this.hiddenSince !== null) return null;
        const now = abrNow();
        if (this.lastSampleAt !== null && now - this.lastSampleAt > 3000) {
            this.stableSince = null;
            this.audioHealthySince = null;
            this.resetCounters();
        }
        this.lastSampleAt = now;
        if (s.paused || !this.isAutoMode) {
            this.stableSince = null;
            this.audioHealthySince = null;
            this.resetCounters();
            if (this.upgradeTrial?.confirmedAt != null) this.upgradeTrial.confirmedAt = now;
            if (this.pendingTrackId !== null) this.pendingSince = now;
            return null;
        }
        if (this.upgradeTrial?.rejected) return this.rollbackUpgrade(now);
        // Latch on every high media-RTT sample, including ticks that return
        // early for a pending/settling switch: the stat panel is showing the
        // high value, so no upgrade may start until it has been low again.
        const currentRttMs = Number(s.rttMs) || 0;
        if (currentRttMs > ABR_CFG.RTT_UPGRADE_BLOCK_MS) {
            this.rttBlockedUntil = Math.max(
                this.rttBlockedUntil,
                now + ABR_CFG.RTT_UPGRADE_LATCH_MS);
        }
        if (this.pendingTrackId !== null) {
            if (now - this.pendingSince < ABR_CFG.PENDING_TIMEOUT_MS) {
                this.lastDecision = 'pending';
                return null;
            }
            if (this.upgradeTrial) return this.rollbackUpgrade(now);
            this.pendingTrackId = null;
            this.pendingSince = 0;
        }

        this.lastDecision = 'hold';
        this.lastReason = '';
        this.upgradeMinFps = null;
        const activeIndex = this.ladderIndex(this.currentTrackId);
        const onAudioOnly = this.audioTrackId !== null && this.currentTrackId === this.audioTrackId;
        if (this.videoTrackIds.length === 0 ||
            (!onAudioOnly && (!s.isVideoActive || activeIndex < 0))) {
            this.upgradeTrial = null;
            this.stableSince = null;
            this.audioHealthySince = null;
            this.resetCounters();
            return null;
        }
        if (s.candidatePairId !== this.candidatePairId) {
            if (this.candidatePairId !== null) this.layerSettledAt = now;
            this.candidatePairId = s.candidatePairId;
            this.rttWindow = [];
            this.stableSince = null;
            this.audioHealthySince = null;
            if (this.upgradeTrial?.confirmedAt != null) this.upgradeTrial.confirmedAt = now;
            this.resetCounters();
        }
        if (now - this.startedAt < ABR_CFG.WARMUP_MS || now - this.layerSettledAt < ABR_CFG.LAYER_SETTLE_MS) return null;

        // The selected layer is still waiting for its first frame. Counting
        // that as bad media is what made a slow but successful switch cascade
        // into another switch and then audio-only.
        if (s.layerSwitchRendering) {
            this.lastDecision = 'switch_rendering';
            this.resetCounters();
            if (this.upgradeTrial && now - (this.upgradeTrial.confirmedAt ?? this.layerSettledAt) >= ABR_CFG.UPGRADE_TRIAL_MS) {
                return this.rollbackUpgrade(now);
            }
            return null;
        }

        // Audio-only is the tier below the lowest video layer. Only recover
        // when ABR itself parked there; a user-paused video also looks like
        // currentTrackId === audioTrackId and must stay paused.
        if (onAudioOnly) {
            return this.evaluateAudioOnlyRecovery(s, now);
        }

        // Device-imposed ceiling (e.g. low battery -> 720p) takes precedence
        // over normal ABR. Downgrade immediately to the highest allowed layer.
        if (this.maxLayerHeight > 0) {
            const currentShortSide = this.trackShortSide(this.currentTrackId);
            if (currentShortSide > this.maxLayerHeight) {
                const capped = this.highestAllowedLayer();
                if (capped !== null && capped !== this.currentTrackId) {
                    return this.issueSwitch(capped, 'battery_cap', now);
                }
            }
        }

        let downgradeReason = 'fps_low';
        if (s.hasVideoSample || s.frozen) {
            const rttStable = this.rttStable(s.rttMs);
            const congested = this.rttCongested(s.rttMs);
            this.observeRTT(s.rttMs);
            const hasNominalFps = Number.isFinite(s.sourceFps) && s.sourceFps > 0;
            if (hasNominalFps) {
                this.nominalSourceFps = s.sourceFps;
                this.sourceFpsReference = s.sourceFps;
            }
            const arrivals = s.arrivalFps ?? null;
            const hasArrivals = Number.isFinite(arrivals) && arrivals > 0;
            const sampleSeconds = Number.isFinite(s.sampleSeconds) && s.sampleSeconds > 0 && s.sampleSeconds <= 3
                ? s.sampleSeconds : 1;
            if (!hasNominalFps && hasArrivals) {
                this.observeSourceFps(arrivals, sampleSeconds);
            } else {
                this.resetSourceFpsWindow();
            }
            // Compare frame rates against the best/last known source rate, not
            // the current (possibly already throttled) arrival rate - otherwise
            // a permanent bandwidth drop silently lowers the bar and looks
            // healthy instead of triggering a downgrade.
            const upgradeReference = hasNominalFps ? s.sourceFps
                : (this.nominalSourceFps > 0 ? this.nominalSourceFps
                    : (this.sourceFpsReference > 0 ? this.sourceFpsReference : this.sourceFpsAverage));
            const decodeReference = Number.isFinite(upgradeReference) && upgradeReference > 0
                ? upgradeReference : (arrivals ?? s.sourceFps);
            const fpsLow = Number.isFinite(decodeReference) && decodeReference >= ABR_CFG.SOURCE_FPS_MIN &&
                Number.isFinite(s.fps) && s.fps < decodeReference * ABR_CFG.FPS_LOW_RATIO;
            // TCP can queue media without reporting RTP loss. Slower frame
            // arrivals count alongside an RTT spike on the same ICE pair, and
            // are also a direct congestion signal on their own (pure bandwidth
            // throttling can drop frames without loss or an RTT spike).
            const arrivalReference = Math.max(
                hasNominalFps ? s.sourceFps : 0,
                this.nominalSourceFps,
                this.sourceFpsReference,
                this.arrivalFps);
            const arrivalsLow = arrivalReference >= ABR_CFG.SOURCE_FPS_MIN &&
                Number.isFinite(arrivals) && arrivals < arrivalReference * ABR_CFG.FPS_LOW_RATIO;
            const jitterMs = s.jitterDelayMs;
            const growing = s.protocol === 'tcp' && Number.isFinite(jitterMs) &&
                this.previousJitterMs !== null && jitterMs - this.previousJitterMs >= ABR_CFG.TCP_BUFFER_GROWTH_MS;
            this.previousJitterMs = Number.isFinite(jitterMs) ? jitterMs : null;
            this.bufferGrowthSamples = growing ? this.bufferGrowthSamples + 1 : 0;
            const bufferBad = this.bufferGrowthSamples >= 2;
            const loss = s.protocol === 'udp' ? s.lossPct || 0 : 0;
            const outputLow = Number.isFinite(s.jitterOutputFps) && Number.isFinite(decodeReference) &&
                s.jitterOutputFps < decodeReference * ABR_CFG.FPS_LOW_RATIO;
            const stalled = s.fps === 0 || s.jitterOutputFps === 0 || s.frozen === true;
            const abnormal = arrivalsLow || outputLow || congested || bufferBad || loss >= ABR_CFG.LOSS_DOWNGRADE_PCT;
            const averageLow = Number.isFinite(s.statsFps) && s.statsFps < ABR_CFG.FPS_DOWNGRADE_THRESHOLD;
            const bad = stalled || (averageLow && abnormal);
            this.lowFpsSeconds = bad ? this.lowFpsSeconds + sampleSeconds : 0;
            this.severeSeconds = stalled ? this.severeSeconds + sampleSeconds : 0;
            if (stalled) downgradeReason = 'decode_stall';
            // Let the current layer qualify more readily, while requiring the
            // higher layer to pass the existing, stricter confirmation check.
            const recoveringVideo = this.upgradeTrial?.from === this.audioTrackId && this.audioTrackId !== null;
            const fpsTolerance = this.upgradeTrial
                ? ABR_CFG.UPGRADE_TRIAL_FPS_TOLERANCE
                : Math.min(ABR_CFG.UPGRADE_FPS_TOLERANCE,
                    Math.max(ABR_CFG.UPGRADE_TRIAL_FPS_TOLERANCE, upgradeReference * 0.2));
            this.upgradeMinFps = Number.isFinite(upgradeReference) && upgradeReference > 0
                ? (recoveringVideo ? upgradeReference * 0.5 : upgradeReference - fpsTolerance)
                : null;
            const decodeCaughtUp = this.upgradeMinFps !== null && Number.isFinite(s.statsFps) &&
                s.statsFps > 0 && s.statsFps >= this.upgradeMinFps;
            // A short decode dip interrupts the healthy streak for upgrades.
            // Downgrading for low FPS requires a persistently low average.
            const healthy = decodeCaughtUp && (!fpsLow || recoveringVideo) && !stalled &&
                !abnormal && rttStable && loss <= ABR_CFG.LOSS_UPGRADE_PCT;
            if (healthy) {
                this.goodMediaStreak++;
                this.stableSince ??= now;
                if (arrivals >= ABR_CFG.SOURCE_FPS_MIN) {
                    const previous = this.arrivalFps || arrivals;
                    this.arrivalFps = previous * 0.8 + arrivals * 0.2;
                }
                const sustainedFps = Number.isFinite(s.statsFps) ? s.statsFps
                    : (Number.isFinite(s.fps) ? s.fps : null);
                if (sustainedFps !== null) {
                    this.recordSustainedFps(now, sampleSeconds, sustainedFps);
                }
            } else {
                this.goodMediaStreak = 0;
                this.stableSince = null;
                this.resetSustainedFpsWindow();
                this.lastReason = bad ? downgradeReason : (fpsLow || averageLow) ? 'fps_low'
                    : upgradeReference === null ? 'no_source_fps'
                    : !Number.isFinite(s.statsFps) ? 'collecting_decoded_fps'
                    : !decodeCaughtUp ? 'decode_below_source' : !rttStable ? 'rtt_unstable' : 'packet_loss';
            }
        } else {
            this.stableSince = null;
            this.resetCounters();
            this.lastReason = 'no_video_sample';
        }

        const heavyStall = this.severeSeconds > ABR_CFG.HEAVY_STALL_SECONDS ||
            Math.min(s.freezeSeconds || 0, (now - this.layerSettledAt) / 1000) > ABR_CFG.HEAVY_STALL_SECONDS;
        const mediaBad = this.lowFpsSeconds >= ABR_CFG.FPS_DOWNGRADE_SECONDS;
        if (this.upgradeTrial) {
            // An upgrade trial on a link that is already this slow cannot be
            // confirmed; return to the exact pre-trial layer and back off.
            if (Number(s.rttMs) > ABR_CFG.RTT_UPGRADE_BLOCK_MS ||
                now < this.rttBlockedUntil) {
                return this.rollbackUpgrade(now);
            }
            const since = now - this.upgradeTrial.confirmedAt;
            const healthy = this.goodMediaStreak >= ABR_CFG.GOOD_MEDIA_CONFIRMATIONS;
            if (mediaBad || heavyStall || (since >= ABR_CFG.UPGRADE_TRIAL_MS && !healthy)) {
                return this.rollbackUpgrade(now);
            }
            if (since >= ABR_CFG.UPGRADE_TRIAL_MS && healthy) {
                this.upgradeTrial = null;
                this.upgradeBackoffMs = ABR_CFG.UPGRADE_BACKOFF_MS;
                this.lastDecision = 'upgrade_confirmed';
                console.log('[ABR] Upgrade confirmed: track=' + this.currentTrackId);
            } else {
                this.lastDecision = 'upgrade_trial';
            }
            // Give each trial its own observation period before another step.
            return null;
        }
        if (mediaBad || heavyStall) {
            if (activeIndex > 0) {
                const target = this.videoTrackIds[heavyStall ? 0 : activeIndex - 1];
                return this.issueSwitch(target, heavyStall ? 'heavy_stall' : downgradeReason, now);
            }
            // Even the lowest video layer is unhealthy: park on audio. The
            // existing upgrade backoff was meant for video trials, so clear
            // it here; if the eventual audio -> video trial fails, that path
            // arms a fresh backoff itself.
            if (heavyStall && this.audioTrackId !== null) {
                this.audioHealthySince = null;
                // The backoff was for video upgrades; do not let it keep us
                // on audio after the audio stream itself has recovered.
                this.upgradeBackoffUntil = 0;
                return this.issueSwitch(this.audioTrackId, 'audio_only', now);
            }
        }

        // No quality upgrade while the media path is already this slow. Reset
        // the stability clock so the link must be under the limit for the
        // normal observation period after RTT recovers.
        if (Number(s.rttMs) > ABR_CFG.RTT_UPGRADE_BLOCK_MS ||
            now < this.rttBlockedUntil) {
            this.stableSince = null;
            this.lastDecision = 'rtt_hold';
            this.lastReason = 'rtt_high';
            return null;
        }

        const target = this.videoTrackIds[activeIndex + 1];
        if (target === undefined) {
            this.lastReason = 'highest_layer';
            return null;
        }
        if (this.maxLayerHeight > 0 && this.trackShortSide(target) > this.maxLayerHeight) {
            this.lastReason = 'battery_cap';
            return null;
        }
        if (now < this.upgradeBackoffUntil) {
            this.lastReason = 'upgrade_backoff';
            return null;
        }
        if (now - this.startedAt < ABR_CFG.WARMUP_MS) {
            this.lastReason = 'warmup';
            return null;
        }
        if (this.goodMediaStreak < ABR_CFG.GOOD_MEDIA_CONFIRMATIONS) {
            this.lastReason ||= 'waiting_for_healthy_samples';
            return null;
        }

        const ultraHdGate = this.needsUltraHdUpgradeGate(target);
        const stableMs = ultraHdGate
            ? ABR_CFG.ULTRA_HD_UPGRADE_STABLE_MS
            : ABR_CFG.UPGRADE_STABLE_MS;
        if (now - this.stableSince < stableMs) {
            this.lastReason = ultraHdGate ? 'observing_ultra_hd_stability' : 'observing_stable_playback';
            return null;
        }
        if (ultraHdGate) {
            const averageFps = this.sustainedFpsAverage();
            if (averageFps === null || averageFps < ABR_CFG.ULTRA_HD_UPGRADE_MIN_FPS) {
                this.lastReason = 'ultra_hd_fps_below_target';
                return null;
            }
        }

        this.upgradeTrial = { from: this.currentTrackId, fromTrack: this.trackRegistry[this.currentTrackId], target, confirmedAt: null };
        return this.issueSwitch(target, 'stable_playback', now);
    }
}



exports["ABREngine"] = ABREngine;
};

__modules["/sei-timestamp.mjs"] = function (module, exports, __require) {

// Reads the OBS abs-timestamp SEI (see docs/obs-abs-timestamp-protocol.md
// in the OBS repo) directly out of the received H.264/H.265 bitstream via
// WebCodecs Insertable Streams (RTCRtpReceiver.createEncodedStreams()).
//
// Unlike the OBS_TIMESTAMP server relay (see obs-timestamp.mjs /
// obs_timestamp_broadcast.go), the SEI travels inside the encoded frame
// itself, so it survives mmx-to-mmx cascading (origin -> edge -> ...)
// without any server-side relay code: mmx's WHIP/WHEP path is pure RTP
// passthrough (UseRTPPackets: true end to end), and the ABR track
// selector's remuxer only strips SPS/PPS/AUD, never SEI. It's also
// inherently correct for whichever simulcast layer is currently being
// decoded - no rid matching needed, since these are the frames the browser
// is actually about to decode.
//
// HEVC/H264 multitrack (see
// docs/design/whip-hevc-h264-multitrack-simulcast-design.zh-CN.md): ppobs
// embeds the identical SEI payload in both codecs' bitstreams (see
// abs-ts.h in the OBS repo, which SEI-injects every packet_callback
// regardless of which WHIP session it belongs to), so only the NAL
// container format differs between the two - see findObsAbsTimestamp's
// `codec` parameter.
//
// Chromium-only (createEncodedStreams requires the PeerConnection to be
// constructed with { encodedInsertableStreams: true }, see mmxplayer.js);
// on browsers without it, attachSeiTimestampReader() is a no-op returning
// false, and the caller should keep relying on the OBS_TIMESTAMP server relay.

const OBS_ABS_TS_SEI_UUID = new Uint8Array([
    0x4F, 0x42, 0x53, 0x2D, 0x41, 0x42, 0x53, 0x54, // "OBS-ABST"
    0x53, 0x2D, 0x53, 0x45, 0x49, 0x2D, 0x76, 0x31, // "S-SEI-v1"
]);

function bytesEqualAt(data, offset, needle) {
    if (offset + needle.length > data.length) return false;
    for (let i = 0; i < needle.length; i++) {
        if (data[offset + i] !== needle[i]) return false;
    }
    return true;
}

// Removes H.264 emulation-prevention bytes (00 00 03 -> 00 00) from a NAL's
// raw bytes, needed before interpreting SEI payload type/size/content:
// escaping is part of RBSP encoding itself, independent of Annex-B framing.
function unescapeRBSP(nal) {
    const out = new Uint8Array(nal.length);
    let o = 0;
    let zeroRun = 0;
    for (let i = 0; i < nal.length; i++) {
        const b = nal[i];
        if (zeroRun >= 2 && b === 0x03 && i + 1 < nal.length && nal[i + 1] <= 0x03) {
            zeroRun = 0;
            continue; // drop emulation_prevention_three_byte
        }
        out[o++] = b;
        zeroRun = (b === 0) ? zeroRun + 1 : 0;
    }
    return out.subarray(0, o);
}

// Finds Annex-B start codes (00 00 01 / 00 00 00 01) in `data` and returns
// the byte range of each NAL (header + RBSP, excluding the start code).
function* iterateAnnexBNALs(data) {
    const len = data.length;
    let i = 0;
    let nalStart = -1;
    while (i + 2 < len) {
        if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1) {
            if (nalStart >= 0) yield data.subarray(nalStart, i);
            nalStart = i + 3;
            i += 3;
            continue;
        }
        i++;
    }
    if (nalStart >= 0 && nalStart < len) yield data.subarray(nalStart, len);
}

// NAL unit type and header length for each codec's Annex-B framing. H.264's
// header is one byte (nal_unit_type in bits 0-4); H.265/HEVC's is two bytes
// (nal_unit_type in bits 1-6 of the first byte - see Rec. ITU-T H.265
// §7.3.1.2). Both codecs' SEI *message* syntax (payloadType/payloadSize/
// payload, Rec. ITU-T H.264|H.265 Annex D.1) is identical, so only NAL
// header parsing needs to branch.
const NAL_KIND_H264_SEI = 6;
const NAL_KIND_HEVC_SEI_PREFIX = 39;
const NAL_KIND_HEVC_SEI_SUFFIX = 40;

function parseNalHeader(codec, firstByte) {
    if (codec === 'hevc') {
        return { type: (firstByte >> 1) & 0x3F, headerLen: 2 };
    }
    return { type: firstByte & 0x1F, headerLen: 1 };
}

function isSeiNal(codec, nalType) {
    if (codec === 'hevc') return nalType === NAL_KIND_HEVC_SEI_PREFIX || nalType === NAL_KIND_HEVC_SEI_SUFFIX;
    return nalType === NAL_KIND_H264_SEI;
}

// Scans one encoded H.264/H.265 access unit for a user_data_unregistered
// SEI NAL (payload type 5) carrying the OBS abs-timestamp UUID, returning
// the embedded timestamp_ms (see protocol doc section 2), or null if
// absent. `codec` is 'h264' (default) or 'hevc' - see the NAL_KIND_*
// constants above for why the two need different header parsing.
function findObsAbsTimestamp(data, codec) {
    for (const rawNal of iterateAnnexBNALs(data)) {
        if (rawNal.length < 2) continue;
        // strip trailing zero-padding some encoders leave before the next start code
        let end = rawNal.length;
        while (end > 0 && rawNal[end - 1] === 0) end--;
        if (end < 2) continue;

        const { type: nalType, headerLen } = parseNalHeader(codec, rawNal[0]);
        if (!isSeiNal(codec, nalType)) continue;
        if (end <= headerLen) continue;

        const nal = unescapeRBSP(rawNal.subarray(0, end));
        let p = headerLen; // skip the codec's NAL header

        let payloadType = 0;
        while (p < nal.length && nal[p] === 0xFF) { payloadType += 255; p++; }
        if (p >= nal.length) continue;
        payloadType += nal[p]; p++;

        let payloadSize = 0;
        while (p < nal.length && nal[p] === 0xFF) { payloadSize += 255; p++; }
        if (p >= nal.length) continue;
        payloadSize += nal[p]; p++;

        if (payloadType !== 5 || payloadSize < 24 || p + 24 > nal.length) continue;
        if (!bytesEqualAt(nal, p, OBS_ABS_TS_SEI_UUID)) continue;

        let ts = 0;
        for (let k = 0; k < 8; k++) {
            ts = ts * 256 + nal[p + 16 + k];
        }
        return ts;
    }
    return null;
}

// Attaches an Insertable Streams passthrough transform to a video
// RTCRtpReceiver: every encoded frame is scanned for the OBS abs-timestamp
// SEI and, if found, reported via onTimestamp(timestampMs); frames are
// always forwarded unmodified. Returns false (no-op) if this browser
// doesn't support createEncodedStreams. `codec` is 'h264' (default) or
// 'hevc' - the caller knows which WHEP session (".../h264/whep" vs
// ".../hevc/whep") this receiver's track came from and must pass the
// matching value, since the two codecs' NAL framing differs (see
// findObsAbsTimestamp above).
function parseH264NominalFps(nal) {
    const rbsp = unescapeRBSP(nal.subarray(1));
    let offset = 0;
    function bits(count) {
        if (offset + count > rbsp.length * 8) throw new RangeError('Truncated SPS');
        let value = 0;
        while (count-- > 0) {
            value = value * 2 + ((rbsp[offset >> 3] >> (7 - (offset & 7))) & 1);
            offset++;
        }
        return value;
    }
    function ue() {
        let zeroes = 0;
        while (bits(1) === 0) {
            if (++zeroes > 31) throw new RangeError('Invalid SPS Golomb code');
        }
        return 2 ** zeroes - 1 + bits(zeroes);
    }
    function se() {
        const code = ue();
        return code % 2 ? (code + 1) / 2 : -code / 2;
    }
    const profile = bits(8);
    bits(16); // constraint flags and level
    ue(); // SPS ID
    if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135, 144].includes(profile)) {
        const chroma = ue();
        if (chroma === 3) bits(1);
        ue(); // bit_depth_luma_minus8
        ue(); // bit_depth_chroma_minus8
        bits(1); // qpprime_y_zero_transform_bypass_flag
        if (bits(1)) {
            for (let i = 0; i < (chroma === 3 ? 12 : 8); i++) {
                if (!bits(1)) continue;
                let last = 8;
                let next = 8;
                for (let j = 0; j < (i < 6 ? 16 : 64); j++) {
                    if (next !== 0) next = (last + se()) & 255;
                    if (next !== 0) last = next;
                }
            }
        }
    }
    ue(); // log2_max_frame_num_minus4
    const order = ue();
    if (order === 0) ue();
    if (order === 1) {
        bits(1);
        se();
        se();
        const cycle = ue();
        if (cycle > 255) throw new RangeError('Invalid SPS picture order cycle');
        for (let i = 0; i < cycle; i++) se();
    }
    ue(); // max_num_ref_frames
    bits(1);
    ue(); // width in macroblocks
    ue(); // height in map units
    const progressive = bits(1);
    if (!progressive) bits(1);
    bits(1);
    if (bits(1)) { // cropping
        for (let i = 0; i < 4; i++) ue();
    }
    if (!progressive || !bits(1)) return null; // VUI present
    if (bits(1) && bits(8) === 255) bits(32); // aspect ratio
    if (bits(1)) bits(1); // overscan
    if (bits(1)) {
        bits(4); // video format and full range
        if (bits(1)) bits(24); // colour description
    }
    if (bits(1)) {
        ue();
        ue();
    }
    if (!bits(1)) return null; // timing info present
    const tick = bits(32);
    const scale = bits(32);
    const fixed = bits(1);
    const fps = scale / (2 * tick);
    return fixed && fps > 0 && fps <= 240 ? fps : null;
}

function attachSeiTimestampReader(receiver, onTimestamp, codec, onFrame, onNominalFps) {
    if (!receiver || typeof receiver.createEncodedStreams !== 'function') return false;

    const resolvedCodec = codec === 'hevc' ? 'hevc' : 'h264';

    let streams;
    try {
        streams = receiver.createEncodedStreams();
    } catch (e) {
        console.warn('[SEI] createEncodedStreams failed:', e && e.message);
        return false;
    }

    const transform = new TransformStream({
        transform(frame, controller) {
            try {
                onFrame?.(frame);
            } catch { /* Keep timestamp parsing independent of diagnostics. */ }
            try {
                const data = new Uint8Array(frame.data);
                const ts = findObsAbsTimestamp(data, resolvedCodec);
                if (ts !== null) onTimestamp(ts);
            } catch (e) {
                // A parse error must never break playback - just skip this frame.
            }
            if (onNominalFps && resolvedCodec === 'h264' && frame.type === 'key') {
                try {
                    for (const nal of iterateAnnexBNALs(new Uint8Array(frame.data))) {
                        if ((nal[0] & 31) === 7) onNominalFps(parseH264NominalFps(nal));
                    }
                } catch { /* Invalid SPS must never prevent playback. */ }
            }
            controller.enqueue(frame);
        }
    });

    streams.readable.pipeThrough(transform).pipeTo(streams.writable).catch((e) => {
        console.warn('[SEI] insertable-streams pipeline error:', e && e.message);
    });

    return true;
}

// Consumes and forwards an encoded-streams receiver without inspecting it.
// Chrome routes EVERY inbound encoded track through the insertion point as
// soon as the PeerConnection is built with { encodedInsertableStreams: true },
// not just the one receiver whose transform we create. If we only consume the
// video receiver (for the SEI reader above) and leave audio unconsumed, the
// audio frames are received and assembled but never released to the decoder:
// getStats() shows audio packets/bytes climbing with totalSamplesReceived 0
// and audioLevel 0, so the stream is audibly silent even after unmuting.
// Audio needs no parsing, so a passthrough transform is enough to unblock it.
function attachPassthroughTransform(receiver) {
    if (!receiver || typeof receiver.createEncodedStreams !== 'function') return false;

    let streams;
    try {
        streams = receiver.createEncodedStreams();
    } catch (e) {
        console.warn('[EncodedStreams] createEncodedStreams failed:', e && e.message);
        return false;
    }

    const transform = new TransformStream({
        transform(frame, controller) {
            controller.enqueue(frame);
        }
    });

    streams.readable.pipeThrough(transform).pipeTo(streams.writable).catch((e) => {
        console.warn('[EncodedStreams] passthrough pipeline error:', e && e.message);
    });

    return true;
}



exports["attachSeiTimestampReader"] = attachSeiTimestampReader;
exports["attachPassthroughTransform"] = attachPassthroughTransform;
exports["findObsAbsTimestamp"] = findObsAbsTimestamp;
exports["parseH264NominalFps"] = parseH264NominalFps;
};

__modules["/codec-capability.mjs"] = function (module, exports, __require) {

// Browser HEVC playback capability detection - see
// docs/design/whip-hevc-h264-multitrack-simulcast-design.zh-CN.md §4.4.
//
// The result decides which of ppobs's two independent WHIP publish paths
// (".../h264/whep" or ".../hevc/whep") this player requests, so it must be
// resolved *before* the WHEP handshake starts - there's no ABR-style
// mid-stream codec switch, since the two codecs are on entirely separate
// WHIP/WHEP sessions server-side (see the design doc's §2.2).
//
// Detection is deliberately conservative: any failure, unsupported API, or
// inconclusive result falls back to H264, which every target browser can
// decode. HEVC is only selected when the browser affirmatively reports
// support.

// A single representative HEVC profile/level string is enough to answer
// "can this browser decode HEVC over WebRTC at all" - ppobs's HEVC
// Simulcast layers all share the same encoder/profile (see
// WHIPHevcEncoders.hpp in the ppobs repo), so per-resolution probing isn't
// needed here.
const HEVC_MEDIA_CAPABILITIES_CODEC = 'hvc1.1.6.L93.B0';
const HEVC_RTP_MIME_TYPES = ['video/H265', 'video/HEVC'];

// 1. navigator.mediaCapabilities.decodingInfo() - the standards-track API
// for "can this browser decode and smoothly play this codec". Asking for a
// WebRTC media type keeps the query aligned with how the frame will
// actually be delivered (over RTP, not a container demuxer).
async function hevcSupportedViaMediaCapabilities() {
    if (!navigator.mediaCapabilities || typeof navigator.mediaCapabilities.decodingInfo !== 'function') {
        return null; // API unavailable - caller tries the next method
    }
    try {
        const result = await navigator.mediaCapabilities.decodingInfo({
            type: 'webrtc',
            video: {
                contentType: `video/mp4; codecs="${HEVC_MEDIA_CAPABILITIES_CODEC}"`,
                width: 1920,
                height: 1080,
                bitrate: 3000000,
                framerate: 30,
            },
        });
        return !!(result && result.supported);
    } catch (e) {
        console.warn('[CodecCapability] mediaCapabilities.decodingInfo failed:', e && e.message);
        return null;
    }
}

// 2. RTCRtpReceiver.getCapabilities('video') - lists every codec the local
// WebRTC implementation can negotiate as a receiver, independent of the
// mediaCapabilities API's own (sometimes more conservative) judgment about
// "smooth" playback. Used as a fallback, per the design doc's suggested
// detection order.
function hevcSupportedViaRtpCapabilities() {
    if (typeof RTCRtpReceiver === 'undefined' || typeof RTCRtpReceiver.getCapabilities !== 'function') {
        return null;
    }
    try {
        const caps = RTCRtpReceiver.getCapabilities('video');
        if (!caps || !Array.isArray(caps.codecs)) return null;
        return caps.codecs.some((c) => HEVC_RTP_MIME_TYPES.includes(c.mimeType));
    } catch (e) {
        console.warn('[CodecCapability] RTCRtpReceiver.getCapabilities failed:', e && e.message);
        return null;
    }
}

// Cached across calls within a page load: capability doesn't change at
// runtime, and repeating the async mediaCapabilities probe on every
// (re)connect would just add latency to stream start for no benefit.
let cachedHevcSupport = null;

async function isHevcPlaybackSupported() {
    if (cachedHevcSupport !== null) return cachedHevcSupport;

    // Ask both probes and accept EITHER as a yes. The WebRTC
    // mediaCapabilities query is unreliable in Chrome - a
    // {type:'webrtc', contentType:'video/mp4; codecs="hvc1..."'} request can
    // answer supported:false even on a browser that negotiates and hardware-
    // decodes H265 over WebRTC - and treating that "false" as final (the old
    // behaviour, where RTCRtpReceiver was only consulted when
    // mediaCapabilities was *inconclusive*) is exactly what made HEVC
    // unplayable on a capable browser. RTCRtpReceiver.getCapabilities is the
    // authoritative signal for "this WebRTC stack offers H265", so it can
    // override a mediaCapabilities false; only when neither probe affirms
    // support do we fall back to the always-available H264.
    const viaMediaCapabilities = await hevcSupportedViaMediaCapabilities();
    const viaRtpCapabilities = hevcSupportedViaRtpCapabilities();
    cachedHevcSupport = viaMediaCapabilities === true || viaRtpCapabilities === true;
    playbackDebugLog(`[CodecCapability] HEVC playback supported: ${cachedHevcSupport}` +
        ` (mediaCapabilities=${viaMediaCapabilities}, rtpCapabilities=${viaRtpCapabilities})`);
    return cachedHevcSupport;
}

// Public entry point matching the design doc's §4.4 sketch exactly.
async function selectPlaybackCodec() {
    return (await isHevcPlaybackSupported()) ? 'hevc' : 'h264';
}



exports["isHevcPlaybackSupported"] = isHevcPlaybackSupported;
exports["selectPlaybackCodec"] = selectPlaybackCodec;
};

__modules["/time-sync.mjs"] = function (module, exports, __require) {

// Application-layer NTP-style clock offset calibration against ppcenter's
// /ws/play endpoint (PLY-014 / CTR-020; see docs/tech/P2P-latency-measurement.md).
//
// Why this exists: p2p delay is computed as `now - <timestamp ppobs embedded
// when it sent the frame>`. That subtraction is only meaningful if both
// clocks share a base. ppobs disciplines itself against public NTP servers
// (see ntp-clock.c in the OBS repo), but a browser can't do real NTP - no
// UDP 123 - so its raw Date.now() may sit anywhere relative to UTC. Feeding
// an uncorrected clock into that subtraction produces nonsense: negative
// delays when the local clock runs ahead, absurdly large ones when it lags.
//
// The fix is the four-timestamp algorithm NTP uses internally, run over an
// ordinary WebSocket against ppcenter (which does run a real NTP daemon):
//
//   T1 = local time when the probe was sent
//   T2 = ppcenter's time when it received the probe
//   T3 = ppcenter's time when it replied
//   T4 = local time when the reply arrived
//
//   offset = ((T2 - T1) + (T3 - T4)) / 2   ~= ppcenterClock - localClock
//   rtt    = (T4 - T1) - (T3 - T2)         // network only, minus server time
//
// Correcting the local reading means ADDING offset, not subtracting it. The
// sign is easy to invert by accident, so: if the local clock runs 100ms ahead
// of ppcenter, offset comes out as -100, and local + (-100) cancels it.
//
// The algorithm assumes the two network directions are roughly symmetric.
// That's the standard NTP/PTP premise - it won't give microsecond accuracy,
// but it's far more than enough to tell a 200ms delay from a 145-second
// clock artifact.

const DEFAULT_PPCENTER_URL = 'http://127.0.0.1:18000';
// 10 minutes: device clocks drift, so a single calibration at startup goes
// stale over a long broadcast, but the resync itself costs a burst of
// sampleCount WebSocket messages on an already-open connection (no new
// connection - the 30s server ping in ppcenter's play_hub.go already keeps
// this socket alive regardless of how rarely TIME_SYNC fires). At a typical
// uncorrected consumer clock's worst-case drift (~100ppm), 10 minutes is
// ~60ms of worst-case staleness - still small next to the 70-400ms
// latencies this measures, and far cheaper at scale than the previous 45s
// cadence. Keep in sync with ppobs's mirror (ppcenter-time-sync.cpp's
// RESYNC_INTERVAL_MS) and ntp-clock.c's NTP_PPCENTER_STALE_NS, which must
// stay larger than this or ppobs's offset looks stale before its own next
// resync and it falls back to public NTP more often than intended.
const DEFAULT_RESYNC_INTERVAL_MS = 600000;
const DEFAULT_SAMPLE_COUNT = 6;
const SAMPLE_SPACING_MS = 150;
const PROBE_TIMEOUT_MS = 5000;
const RECONNECT_DELAY_MS = 3000;

class TimeSync {
    constructor(options) {
        const opts = options || {};
        this.ppcenter = opts.ppcenter || DEFAULT_PPCENTER_URL;
        this.resyncIntervalMs = opts.resyncIntervalMs || DEFAULT_RESYNC_INTERVAL_MS;
        this.sampleCount = opts.sampleCount || DEFAULT_SAMPLE_COUNT;
        this.onStateChange = opts.onStateChange || null;
        // Injectable so tests can drive the socket deterministically; falls
        // back to the browser global in normal use.
        this.WebSocketImpl = opts.WebSocketImpl ||
            (typeof WebSocket !== 'undefined' ? WebSocket : undefined);
        if (!this.WebSocketImpl) throw new Error('TimeSync requires a WebSocket implementation');

        this.ws = null;
        this.offsetMs = null;
        this.lastSyncAt = null;
        this.lastSyncRttMs = null;
        this.resyncTimer = null;
        this.reconnectTimer = null;
        this.pending = new Map(); // t1 -> { resolve, reject, timer }
        this.closed = false;
    }

    // Offset-corrected wall clock, or null when no calibration has succeeded
    // yet. Callers MUST treat null as "can't compute a delay yet" rather than
    // silently falling back to Date.now() - that fallback is exactly the bug
    // this class exists to prevent.
    now() {
        if (this.offsetMs === null) return null;
        return Date.now() + this.offsetMs;
    }

    isReady() {
        return this.offsetMs !== null;
    }

    start() {
        this.closed = false;
        return this._ensureConnected()
            .then(() => this.calibrate())
            .then((ok) => {
                this._scheduleResync();
                return ok;
            });
    }

    stop() {
        this.closed = true;
        if (this.resyncTimer) {
            clearTimeout(this.resyncTimer);
            this.resyncTimer = null;
        }
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        this.pending.forEach((p) => {
            clearTimeout(p.timer);
            p.reject(new Error('time sync stopped'));
        });
        this.pending.clear();
        if (this.ws) {
            const ws = this.ws;
            this.ws = null;
            ws.onclose = null;
            try { ws.close(); } catch (e) { /* already closing */ }
        }
        this.offsetMs = null;
        this._notify();
    }

    _notify() {
        if (this.onStateChange) {
            this.onStateChange({
                ready: this.isReady(),
                offsetMs: this.offsetMs,
                rttMs: this.lastSyncRttMs,
                lastSyncAt: this.lastSyncAt,
            });
        }
    }

    _wsUrl() {
        const u = new URL('/ws/play', this.ppcenter);
        u.protocol = (u.protocol === 'https:') ? 'wss:' : 'ws:';
        return u.toString();
    }

    _ensureConnected() {
        if (this.ws && this.ws.readyState === this.WebSocketImpl.OPEN) return Promise.resolve();
        if (this.closed) return Promise.reject(new Error('time sync stopped'));

        return new Promise((resolve, reject) => {
            let settled = false;
            let ws;
            try {
                ws = new this.WebSocketImpl(this._wsUrl());
            } catch (e) {
                reject(e);
                return;
            }
            this.ws = ws;

            ws.onopen = () => {
                settled = true;
                playbackDebugLog('[TimeSync] connected to ppcenter');
                resolve();
            };
            ws.onmessage = (evt) => this._onMessage(evt);
            ws.onerror = () => {
                if (!settled) {
                    settled = true;
                    reject(new Error('time sync websocket error'));
                }
            };
            ws.onclose = () => {
                if (this.ws === ws) this.ws = null;
                if (!settled) {
                    settled = true;
                    reject(new Error('time sync websocket closed'));
                }
                this._scheduleReconnect();
            };
        });
    }

    // ppcenter may restart or the network may blip; keep trying so a long
    // playback session recovers its calibration instead of showing a stale
    // offset forever.
    _scheduleReconnect() {
        if (this.closed || this.reconnectTimer) return;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (this.closed) return;
            this._ensureConnected()
                .then(() => this.calibrate())
                .catch(() => { /* onclose schedules the next attempt */ });
        }, RECONNECT_DELAY_MS);
    }

    _scheduleResync() {
        if (this.closed) return;
        if (this.resyncTimer) clearTimeout(this.resyncTimer);
        this.resyncTimer = setTimeout(() => {
            this.calibrate()
                .catch(() => { /* keep the previous offset and retry next round */ })
                .then(() => this._scheduleResync());
        }, this.resyncIntervalMs);
    }

    _onMessage(evt) {
        let msg;
        try {
            msg = JSON.parse(evt.data);
        } catch (e) {
            return;
        }
        // /ws/play carries other message types (GET_WHEP_URL/PUB_PTS); ignore
        // everything that isn't our probe reply.
        if (!msg || msg.type !== 'TIME_SYNC_ACK') return;
        const pending = this.pending.get(msg.t1);
        if (!pending) return;
        this.pending.delete(msg.t1);
        clearTimeout(pending.timer);
        pending.resolve(msg);
    }

    _probeOnce() {
        return new Promise((resolve, reject) => {
            if (!this.ws || this.ws.readyState !== this.WebSocketImpl.OPEN) {
                reject(new Error('time sync not connected'));
                return;
            }
            const t1 = Date.now();
            // Date.now() has ms resolution, so two probes in the same
            // millisecond would collide in the pending map keyed by t1.
            if (this.pending.has(t1)) {
                reject(new Error('duplicate probe timestamp'));
                return;
            }
            const timer = setTimeout(() => {
                this.pending.delete(t1);
                reject(new Error('time sync probe timed out'));
            }, PROBE_TIMEOUT_MS);

            this.pending.set(t1, {
                timer,
                reject,
                resolve: (msg) => {
                    const t4 = Date.now();
                    const offsetMs = ((msg.t2 - t1) + (msg.t3 - t4)) / 2;
                    const rttMs = (t4 - t1) - (msg.t3 - msg.t2);
                    resolve({ offsetMs, rttMs });
                },
            });

            try {
                this.ws.send(JSON.stringify({ type: 'TIME_SYNC', t1 }));
            } catch (e) {
                this.pending.delete(t1);
                clearTimeout(timer);
                reject(e);
            }
        });
    }

    // Takes sampleCount probes and keeps the one with the lowest RTT: a
    // shorter round trip means less queuing/jitter skewing the symmetry
    // assumption, so its offset is the most trustworthy. This is the standard
    // NTP/SNTP sample-selection approach. A failed probe isn't fatal; if every
    // probe fails we keep the previous offset rather than writing garbage, and
    // return false so the caller can decide whether to warn.
    calibrate() {
        return this._ensureConnected().then(() => {
            const samples = [];
            let chain = Promise.resolve();

            for (let i = 0; i < this.sampleCount; i++) {
                chain = chain
                    .then(() => this._probeOnce())
                    .then((s) => { samples.push(s); }, () => { /* try the next sample */ })
                    .then(() => new Promise((r) => setTimeout(r, SAMPLE_SPACING_MS)));
            }

            return chain.then(() => {
                if (samples.length === 0) {
                    console.warn('[TimeSync] calibration failed, keeping previous offset');
                    return false;
                }
                const best = samples.reduce((a, b) => (b.rttMs < a.rttMs ? b : a));
                this.offsetMs = best.offsetMs;
                this.lastSyncRttMs = best.rttMs;
                this.lastSyncAt = Date.now();
                playbackDebugLog(
                    `[TimeSync] calibrated: offset=${best.offsetMs.toFixed(1)}ms ` +
                    `rtt=${best.rttMs.toFixed(1)}ms (${samples.length}/${this.sampleCount} samples)`);
                this._notify();
                return true;
            });
        });
    }

    // Fire-and-forget telemetry; drops the report when the socket isn't open
    // rather than buffering, since losing an occasional sample doesn't move a
    // P50/P95/P99 aggregate.
    reportLatency({ path, delayMs } = {}) {
        if (!this.ws || this.ws.readyState !== this.WebSocketImpl.OPEN) return false;
        if (path !== 'edge' && path !== 'p2p') return false;
        if (!Number.isFinite(delayMs)) return false;
        this.ws.send(JSON.stringify({ type: 'LATENCY_REPORT', path, delayMs: Math.round(delayMs) }));
        return true;
    }
}



exports["TimeSync"] = TimeSync;
exports["DEFAULT_PPCENTER_URL"] = DEFAULT_PPCENTER_URL;
};

__modules["/play-request.mjs"] = function (module, exports, __require) {
function parsePlayRequest(search, randomUUID = () => crypto.randomUUID()) {
    const params = new URLSearchParams(search);
    const config = {
        ppcenter: params.get('ppcenter')?.trim() || '',
        appId: params.get('appId')?.trim() || '',
        streamName: params.get('streamName')?.trim() || '',
        txTime: params.get('txTime')?.trim() || '',
        txSecret: params.get('txSecret')?.trim() || '',
        clientId: params.get('clientId')?.trim() || randomUUID(),
        requestRegion: params.get('requestRegion')?.trim() || '',
        codec: ['h264', 'hevc'].includes((params.get('codec') || '').trim().toLowerCase())
            ? (params.get('codec') || '').trim().toLowerCase()
            : '',
    };
    const required = ['ppcenter', 'appId', 'streamName', 'txTime', 'txSecret'];
    const missing = required.filter((key) => !config[key]);
    // All five is a signed link; a partial one is a malformed link, and listing
    // exactly which params are absent makes it fixable instead of a guessing
    // game. None at all is still reported as null so the caller can surface a
    // link notice (there is no manual/direct-play mode any more).
    if (missing.length !== 0 && missing.length !== required.length) {
        throw new Error(
            'ppcenter, appId, streamName, txTime and txSecret must be provided together' +
            ` (missing: ${missing.join(', ')})`);
    }
    return missing.length === 0 ? config : null;
}

async function requestPlayDecision(config, { fetchImpl = fetch, signal, natProbeId, preferP2P = true } = {}) {
    const endpoint = new URL('/v1/play/requests', config.ppcenter).toString();
    // Without the p2p capability ppcenter answers edge-only, which is exactly
    // what the unchecked P2P box should do.
    const capabilities = preferP2P ? ['whep', 'p2p-h264-opus'] : ['whep'];
    const response = await fetchImpl(endpoint, {
        method: 'POST',
        signal,
        headers: {
            'Authorization': `Bearer ${config.appId}:${config.txTime}:${config.txSecret}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            streamName: config.streamName,
            clientId: config.clientId,
            requestRegion: config.requestRegion,
            capabilities,
            ...(config.codec ? { codec: config.codec } : {}),
            ...(natProbeId ? { natProbeId } : {}),
        }),
    });
    let body;
    try {
        body = await response.json();
    } catch {
        body = null;
    }
    if (!response.ok) {
        const error = new Error(body?.message || `play request failed with status ${response.status}`);
        // Carry the wire status/code so a caller can tell a transient
        // "edge not ready yet" apart from a real auth/validation failure
        // (see isTransientPlayError / requestPlayDecisionWithRetry).
        error.status = response.status;
        if (body?.code) error.code = body.code;
        throw error;
    }
    return validatePlayDecision(body);
}

function validatePlayDecision(body) {
    if ((body?.mode !== 'edge-only' && body?.mode !== 'p2p-connect') || !body?.edgeStreamUrl) {
        throw new Error('ppcenter returned an unsupported play decision');
    }
    if (body.mode === 'p2p-connect' && (!body.p2p?.sessionId || !body.p2p?.signalUrl || !body.p2p?.token ||
        !Number.isInteger(body.p2p.raceWindowMs) || body.p2p.raceWindowMs < 0 ||
        !Number.isInteger(body.p2p.connectTimeoutMs) || body.p2p.connectTimeoutMs <= body.p2p.raceWindowMs)) {
        throw new Error('ppcenter returned an invalid P2P decision');
    }
    const edgeStreamUrl = new URL(body.edgeStreamUrl);
    if (edgeStreamUrl.protocol !== 'http:' && edgeStreamUrl.protocol !== 'https:') {
        throw new Error('ppcenter returned an invalid edge stream URL');
    }
    return body;
}

// requestErtspPlayDecision is requestPlayDecision's ERTSP counterpart, kept
// separate rather than folded into it: ERTSP never attempts P2P (no NAT
// probe, no capability toggle) and its decision shape is deliberately
// different - mode "edge-ertsp" and an rtsp:// edgeStreamUrl, which
// requestPlayDecision's validation above rejects on purpose (it only ever
// expects the WHEP contract: "edge-only"/"p2p-connect" and an http(s) URL).
async function requestErtspPlayDecision(config, { fetchImpl = fetch, signal } = {}) {
    const endpoint = new URL('/v1/play/requests', config.ppcenter).toString();
    const response = await fetchImpl(endpoint, {
        method: 'POST',
        signal,
        headers: {
            'Authorization': `Bearer ${config.appId}:${config.txTime}:${config.txSecret}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            streamName: config.streamName,
            clientId: config.clientId,
            requestRegion: config.requestRegion,
            capabilities: ['ertsp'],
        }),
    });
    let body;
    try {
        body = await response.json();
    } catch {
        body = null;
    }
    if (!response.ok) {
        throw new Error(body?.message || `play request failed with status ${response.status}`);
    }
    if (body?.mode !== 'edge-ertsp' || !body?.edgeStreamUrl) {
        throw new Error('ppcenter returned an unsupported play decision');
    }
    const edgeStreamUrl = new URL(body.edgeStreamUrl);
    if (edgeStreamUrl.protocol !== 'rtsp:') {
        throw new Error('ppcenter returned an invalid ERTSP stream URL');
    }
    return body;
}

// ppcenter answers 503 no_edge_available while a stream's Origin is momentarily
// not reporting it. The common cause is benign: a publisher reconnecting or
// switching transport leaves the Origin with no live path for a few seconds,
// and ppcenter only learns the new pipeline set on the node's next heartbeat
// (every 10s). Retrying is exactly right there - the stream is up again a
// moment later - while a genuinely offline stream just exhausts the attempts
// and reports the same error as before. Only this transient class is retried;
// auth/validation failures (401/403/400, ...) throw on the first attempt.
const PLAY_REQUEST_MAX_ATTEMPTS = 6;
const PLAY_REQUEST_RETRY_DELAY_MS = 2000;

function isTransientPlayError(error) {
    if (!error) return false;
    if (error.status === 503) return true;
    if (error.code === 'no_edge_available' || error.code === 'no_healthy_edge') return true;
    // Older ppcenter bodies carry no status/code on the error - fall back to
    // the message text so the retry still engages.
    return /no healthy edge/i.test(error.message || '');
}

async function requestPlayDecisionWithRetry(config, {
    signal,
    natProbeId,
    preferP2P = true,
    fetchImpl,
    maxAttempts = PLAY_REQUEST_MAX_ATTEMPTS,
    retryDelayMs = PLAY_REQUEST_RETRY_DELAY_MS,
    onRetry = null,
} = {}) {
    // Abort-aware delay: a stop/switch while waiting resolves the wait
    // immediately so the loop can observe the aborted signal and bail out
    // instead of holding the request open for the full backoff.
    const delay = (ms) => new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        if (signal) {
            signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
        }
    });

    for (let attempt = 1; ; attempt++) {
        try {
            return await requestPlayDecision(config, { signal, natProbeId, preferP2P, fetchImpl });
        } catch (error) {
            if (error?.name === 'AbortError' || signal?.aborted) throw error;
            if (!isTransientPlayError(error) || attempt >= maxAttempts) throw error;
            if (onRetry) onRetry(attempt, error);
            await delay(retryDelayMs);
            if (signal?.aborted) throw error;
        }
    }
}

exports["parsePlayRequest"] = parsePlayRequest;
exports["requestPlayDecision"] = requestPlayDecision;
exports["validatePlayDecision"] = validatePlayDecision;
exports["requestErtspPlayDecision"] = requestErtspPlayDecision;
exports["PLAY_REQUEST_MAX_ATTEMPTS"] = PLAY_REQUEST_MAX_ATTEMPTS;
exports["PLAY_REQUEST_RETRY_DELAY_MS"] = PLAY_REQUEST_RETRY_DELAY_MS;
exports["isTransientPlayError"] = isTransientPlayError;
exports["requestPlayDecisionWithRetry"] = requestPlayDecisionWithRetry;
};

__modules["/edge-url.mjs"] = function (module, exports, __require) {
// Builds the full WHEP URL for a ppcenter-issued edge stream base.
//
// ppcenter returns the edge stream base, e.g.
//   https://edge-1.edge.pp-cdn.org/{appId}/{streamName}?txTime=..&txSecret=..
// Its path is bare (no codec segment, no /whep) but its query DOES carry the
// txTime/txSecret signature the edge verifies. The client appends the codec it
// can actually decode (see codec-capability.mjs) and the WHEP resource, keeping
// the query intact:
//   .../{stream}/hevc/whep?txTime=..&txSecret=..  when HEVC is supported
//   .../{stream}/h264/whep?txTime=..&txSecret=..  otherwise
//
// Idempotent for a URL that already carries a codec or /whep segment, so it is
// safe regardless of which shape the server hands back.
function buildEdgeWhepUrl(edgeStreamUrl, codecType) {
    if (codecType !== 'h264' && codecType !== 'hevc') {
        throw new Error(`unsupported codecType: ${codecType}`);
    }
    const u = new URL(edgeStreamUrl);
    const parts = u.pathname.split('/').filter(Boolean);
    const whepIndex = parts.lastIndexOf('whep');
    if (whepIndex >= 2 && (parts[whepIndex - 1] === 'h264' || parts[whepIndex - 1] === 'hevc')) {
        parts[whepIndex - 1] = codecType;      // already .../{codec}/whep
    } else if (whepIndex > 0) {
        parts.splice(whepIndex, 0, codecType); // .../whep, no codec segment
    } else {
        parts.push(codecType, 'whep');         // bare stream base
    }
    u.pathname = '/' + parts.join('/');
    return u.toString();
}

exports["buildEdgeWhepUrl"] = buildEdgeWhepUrl;
};

__modules["/whep-url.mjs"] = function (module, exports, __require) {
// pplayer pulls streams over WHEP only. A stream is addressed either by a WHEP
// URL ("https://<edge>/{appId}/{streamName}[/{h264|hevc}]/whep") or, in the
// Stream box, by "appId/streamName". Other pull formats (HLS, FLV, RTMP, SRT,
// RTSP ...) are not played: say so instead of feeding them to the WHEP reader.

const WHEP_ONLY_MESSAGE =
    'pplayer only plays WHEP streams. Use a WHEP URL (ending in /whep) or enter appId/streamName; '
    + 'HLS, FLV, RTMP, SRT and other URLs are not supported.';

// True for an http(s) URL whose path is {appId}/{streamName}[/{codec}]/whep.
function isWhepUrl(raw) {
    try {
        const u = new URL(String(raw || '').trim());
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
        const parts = u.pathname.split('/').filter(Boolean);
        return parts.length >= 3 && parts[parts.length - 1] === 'whep';
    } catch {
        return false;
    }
}

// Direct PPCDN preview URLs are platform playback too. Other direct URLs
// retain their own WHEP discovery (including TURN credentials).
function isPlatformWhepUrl(raw) {
    const { hostname } = new URL(raw);
    return hostname === 'pp-cdn.org' || hostname.endsWith('.pp-cdn.org');
}

// True when the text is a URL (scheme://...) rather than an appId/streamName.
function looksLikeUrl(raw) {
    return /^[a-z][a-z0-9+.-]*:\/\//i.test(String(raw || '').trim());
}

exports["WHEP_ONLY_MESSAGE"] = WHEP_ONLY_MESSAGE;
exports["isWhepUrl"] = isWhepUrl;
exports["isPlatformWhepUrl"] = isPlatformWhepUrl;
exports["looksLikeUrl"] = looksLikeUrl;
};

__modules["/play-decision-runner.mjs"] = function (module, exports, __require) {
const { PlaybackRaceController } = __require("/playback-race-controller.mjs");
const { EdgeWHEPPath, P2PPlaybackPath } = __require("/playback-paths.mjs");

function getEdgeStreamUrl(decision) {
    if (!decision?.edgeStreamUrl) {
        throw new Error('play decision does not include an edgeStreamUrl');
    }
    return decision.edgeStreamUrl;
}

function createPlaybackRace(decision, {
    onSelected,
    onFailed,
    onTelemetry,
    ReaderClass,
    WebSocketClass,
    PeerConnectionClass,
    bufferMs = null,
    enableVisibleTrial = true,
    maxBitrateKbps = 0,
    ControllerClass = PlaybackRaceController,
} = {}) {
    if (decision?.mode !== 'p2p-connect' || !decision.p2p) {
        throw new Error('play decision is not a P2P decision');
    }

    // Both legs get the same buffer length so the viewer sees the latency they
    // asked for regardless of which path ends up on screen. Edge is the default
    // and is shown immediately; P2P is a background upgrade the controller only
    // switches to after verifying it decodes (see PlaybackRaceController). The
    // decision's raceWindowMs/connectTimeoutMs described the old symmetric race
    // and no longer apply - the controller uses its own edge-primary timings.
    const edgePath = new EdgeWHEPPath({ url: getEdgeStreamUrl(decision), ReaderClass, bufferMs });
    const p2pPath = new P2PPlaybackPath({
        session: decision.p2p,
        WebSocketClass,
        PeerConnectionClass,
        bufferMs,
        maxBitrateKbps,
    });
    const controller = new ControllerClass({
        edgePath,
        p2pPath,
        enableVisibleTrial,
        onSelected,
        onFailed,
        onTelemetry,
    });
    return { controller, edgePath, p2pPath };
}

// Builds the direct (non-raced) P2P leg. Under the "ppcenter decides, no
// client-side racing" rule, a p2p-connect decision means the API already
// judged this pair traversable AND the publisher has a free slot, so playback
// connects P2P alone; the edge URL rides along only as a sequential
// failure fallback.
function createDirectP2PPlayback(decision, {
    WebSocketClass,
    PeerConnectionClass,
    bufferMs = null,
    insertableStreams = false,
    onVideoReceiver = null,
    maxBitrateKbps = 0,
} = {}) {
    if (decision?.mode !== 'p2p-connect' || !decision.p2p) {
        throw new Error('play decision is not a P2P decision');
    }
    return new P2PPlaybackPath({
        session: decision.p2p,
        WebSocketClass,
        PeerConnectionClass,
        bufferMs,
        insertableStreams,
        onVideoReceiver,
        maxBitrateKbps,
    });
}

function startPlaybackFromDecision(decision, { startDirectStream, startP2PPlayback }) {
    // p2pAvailable is ppcenter's explicit "a P2P leg can actually be served
    // right now" flag (traversable pair AND a publisher slot reserved). Trust
    // it over mode: an older ppcenter omits it (undefined), which keeps the
    // previous mode-only behaviour; an explicit false means skip the P2P
    // handshake window and go straight to edge.
    if (decision?.mode === 'p2p-connect' && decision.p2pAvailable !== false) {
        if (!startP2PPlayback) {
            throw new Error('p2p-connect decision requires startP2PPlayback');
        }
        startP2PPlayback(decision);
        return 'p2p-connect';
    }
    if (decision?.mode === 'edge-only' || decision?.p2pAvailable === false) {
        startDirectStream(getEdgeStreamUrl(decision));
        return 'edge-only';
    }
    throw new Error('unsupported play decision mode');
}

exports["getEdgeStreamUrl"] = getEdgeStreamUrl;
exports["createPlaybackRace"] = createPlaybackRace;
exports["createDirectP2PPlayback"] = createDirectP2PPlayback;
exports["startPlaybackFromDecision"] = startPlaybackFromDecision;
};

__modules["/playback-race-controller.mjs"] = function (module, exports, __require) {
const PATH_EDGE = 'edge';
const PATH_P2P = 'p2p';

const defaultClock = {
    now: () => Date.now(),
    setTimeout: (callback, delay) => setTimeout(callback, delay),
    clearTimeout: (timer) => clearTimeout(timer),
};

// Edge-primary playback with a verified, non-disruptive P2P upgrade.
//
// Product rule (2026-09-24): P2P exists ONLY to save edge bandwidth and must
// never cost user experience - the viewer defaults to the edge node. So:
//   * Edge is shown the instant it connects. It is the guaranteed path and is
//     NEVER torn down until P2P has proven, on-screen, that it can decode.
//   * P2P runs in the background. It is detected as "delivering media" purely
//     from transport stats (inbound packetsReceived), which move even while the
//     track is off-screen - so a working P2P is found without disturbing edge.
//   * The trial also waits for edge to actually decode a frame, not merely
//     connect: until edge has put a picture up there is nothing to protect and
//     a lot to lose - the trial would blank the viewer's first seconds, and a
//     revert would drop edge back onto a decoder that has to re-acquire a
//     keyframe (production 2026-09-24).
//   * Only then is P2P put on-screen on trial, with edge kept alive; if P2P
//     decodes within a short window it is committed (edge dropped, bandwidth
//     saved), otherwise the visible element reverts to the still-live edge with
//     no gap. A symmetric-NAT viewer (whose P2P ICE never connects, so no
//     packets ever arrive) simply stays on edge and never notices.
//
// Why not decide P2P on framesDecoded directly, like a real race? Because
// Chrome only spins up the decode pipeline for an inbound track once it is
// attached to the on-screen <video> (confirmed in production 2026-09-24: an
// off-screen sink and a MediaStreamTrackProcessor both leave framesDecoded at
// 0). Decode can therefore only be verified after showing the stream, which is
// exactly what the trial does.
class PlaybackRaceController {
    constructor({
        edgePath,
        p2pPath,
        // How long P2P has to start delivering media before we give up on it
        // for this session and stay on edge. A symmetric-NAT viewer never
        // delivers, so this just bounds the wasted background attempt. Kept
        // generous: edge itself can take several seconds to connect and the
        // P2P signal WebSocket handshake can be slow, so a short window would
        // give up before P2P had a fair chance. Cleared as soon as P2P media
        // actually flows (see _p2pMediaFlowing).
        p2pConnectTimeoutMs = 15000,
        // After P2P is put on-screen on trial, how long to confirm it actually
        // decodes before reverting to edge.
        p2pVerifyMs = 2500,
        pollIntervalMs = 150,
        // When false, P2P still connects and is watched from transport stats,
        // but is NEVER put on the visible <video> on trial. Showing a P2P leg
        // that cannot decode blanks the viewer for p2pVerifyMs then reverts - a
        // visible flash for no gain - so the on-screen trial stays off until P2P
        // decode is proven end-to-end (re-enable with ?p2ptrial=1). Edge, which
        // is already decoding, just stays on screen.
        enableVisibleTrial = true,
        onSelected = () => {},
        onFailed = () => {},
        onTelemetry = () => {},
        clock = defaultClock,
    }) {
        if (!edgePath || !p2pPath) {
            throw new TypeError('edgePath and p2pPath are required');
        }
        this.edgePath = edgePath;
        this.p2pPath = p2pPath;
        this.p2pConnectTimeoutMs = p2pConnectTimeoutMs;
        this.p2pVerifyMs = p2pVerifyMs;
        this.pollIntervalMs = pollIntervalMs;
        this.enableVisibleTrial = enableVisibleTrial;
        this.onSelected = onSelected;
        this.onFailed = onFailed;
        this.onTelemetry = onTelemetry;
        this.clock = clock;

        // idle | connecting | playing_edge | p2p_trial | playing_p2p | failed | stopped
        this.state = 'idle';
        this.selectedPath = null;
        this.edgeState = { ready: false, decoding: false, failed: false };
        this.p2pState = { flowing: false, failed: false, done: false };
        this.failureReported = false;
        this._trialSuppressed = false;
        this._timers = new Set();
        this._cancelMediaPoll = null;
        this._cancelEdgeDecodePoll = null;
        this._cancelVerifyPoll = null;
        this._p2pDeadline = null;
        this._verifyDeadline = null;
    }

    start() {
        if (this.state !== 'idle') {
            throw new Error('playback controller can only be started once');
        }
        this.state = 'connecting';
        this._emit('start', { p2pConnectTimeoutMs: this.p2pConnectTimeoutMs, p2pVerifyMs: this.p2pVerifyMs });

        this._startPath(this.edgePath, {
            onReady: () => this._edgeReady(),
            onFailed: (error) => this._edgeFailed(error),
        });
        this._startPath(this.p2pPath, {
            onNegotiated: () => this._p2pNegotiated(),
            onFailed: (error) => this._p2pFailed(error),
        });

        this._p2pDeadline = this._setTimeout(() => {
            if (this.state === 'p2p_trial' || this.state === 'playing_p2p' || this.p2pState.done) return;
            this._emit('p2p_give_up', { reason: 'no_media_within_timeout' });
            this._abandonP2P();
        }, this.p2pConnectTimeoutMs);
    }

    stop(reason = 'player_stopped') {
        if (this.state === 'stopped') return;
        this._teardownPolls();
        this._clearTimers();
        this._stopEdge();
        this._stopP2P();
        this.state = 'stopped';
        this._emit('stopped', { reason });
    }

    getState() {
        return {
            state: this.state,
            selectedPath: this.selectedPath,
            edge: { ...this.edgeState },
            p2p: { ...this.p2pState },
        };
    }

    _startPath(path, callbacks) {
        try {
            Promise.resolve(path.start(callbacks)).catch((error) => callbacks.onFailed(error));
        } catch (error) {
            callbacks.onFailed(error);
        }
    }

    _edgeReady() {
        if (this._terminal() || this.edgeState.ready) return;
        this.edgeState.ready = true;
        // P2P only ever takes the screen after edge is already playing, so at
        // edge-ready time nothing else can hold it; guard regardless.
        if (this.selectedPath === null) {
            this.selectedPath = PATH_EDGE;
            this.state = 'playing_edge';
            this._emit('edge_playing');
            this.onSelected({ path: PATH_EDGE, previousPath: null, reason: 'edge_ready' });
        }
        // "Connected" is not "showing a picture": edge still has to receive a
        // keyframe before the first frame decodes, which is typically a few
        // hundred ms and can be a whole GOP. Handing the screen to the P2P
        // trial during that window means the viewer's first seconds are blank
        // no matter which leg wins - and if the trial then reverts, edge
        // re-attaches and has to wait for a keyframe all over again
        // (production 2026-09-24: P2P took the screen 180ms after edge
        // connected, and nothing had been displayed yet). So the upgrade waits
        // until edge itself has decoded on-screen; only then is there a picture
        // worth risking, and a revert lands on a leg that is already decoding.
        this._cancelEdgeDecodePoll = this._pollInbound(
            () => this.edgePath.pc,
            (report) => report.framesDecoded > 0,
            () => this._edgeDecoding(),
        );
    }

    _edgeDecoding() {
        if (this._terminal() || this.edgeState.decoding) return;
        this.edgeState.decoding = true;
        this._cancelEdgeDecodePoll?.();
        this._cancelEdgeDecodePoll = null;
        this._emit('edge_decoding');
        // P2P media may already be flowing (it connected first); now that edge
        // is on screen and decoding, it is a safe revert target.
        this._maybeUpgradeToP2P();
    }

    _p2pNegotiated() {
        if (this._terminal() || this.p2pState.done || this.p2pState.flowing || this._cancelMediaPoll) return;
        // Watch for real inbound media on the P2P peer without putting it
        // on-screen. packetsReceived advancing on a connected PC means media is
        // actually arriving (a symmetric-NAT viewer never gets here).
        this._cancelMediaPoll = this._pollInbound(
            () => this.p2pPath.pc,
            (report, pc) => report.packetsReceived > 0 &&
                (pc.connectionState === 'connected' || pc.connectionState === 'completed' || pc.connectionState === undefined),
            () => this._p2pMediaFlowing(),
        );
    }

    _p2pMediaFlowing() {
        if (this._terminal() || this.p2pState.done) return;
        this.p2pState.flowing = true;
        this._cancelMediaPoll?.();
        this._cancelMediaPoll = null;
        // Media is flowing, so the "no media within timeout" deadline no longer
        // applies. Clear it here so it cannot fire during the on-screen trial
        // and abandon a P2P leg that is actually working (edge can take several
        // seconds to connect, so the trial often begins right at the deadline).
        this._clearTimer(this._p2pDeadline);
        this._p2pDeadline = null;
        // Edge may not be playing yet (P2P delivered media first); the upgrade
        // waits until it is, so edge is always the revert target.
        this._maybeUpgradeToP2P();
    }

    _maybeUpgradeToP2P() {
        if (this._terminal() || this.p2pState.done) return;
        if (this.state !== 'playing_edge' || !this.p2pState.flowing) return;
        // Never take the screen away from an edge leg that has not put a
        // picture on it yet - see _edgeReady().
        if (!this.edgeState.decoding) return;
        // With the on-screen trial disabled, edge (already decoding) stays put
        // and P2P is never shown; report the settled outcome as edge, once.
        if (!this.enableVisibleTrial) {
            if (!this._trialSuppressed) {
                this._trialSuppressed = true;
                this._emit('p2p_trial_suppressed', { reason: 'visible_trial_disabled' });
            }
            return;
        }
        // Trial: show P2P but keep edge running, so a revert is an instant
        // re-attach of the still-live edge stream with no visible gap.
        this.state = 'p2p_trial';
        this._emit('p2p_trial');
        this.onSelected({ path: PATH_P2P, previousPath: PATH_EDGE, reason: 'p2p_media_flowing' });
        // Confirm P2P actually decodes on-screen within the window, else revert
        // to the still-live edge. The deadline is a single timer (not folded
        // into the poll) so a revert fires deterministically.
        this._verifyDeadline = this._setTimeout(() => this._revertToEdge('p2p_no_decode'), this.p2pVerifyMs);
        this._cancelVerifyPoll = this._pollInbound(
            () => this.p2pPath.pc,
            (report) => report.framesDecoded > 0,
            () => this._commitP2P(),
        );
    }

    _commitP2P() {
        if (this._terminal() || this.state !== 'p2p_trial') return;
        this._cancelVerifyPoll?.();
        this._cancelVerifyPoll = null;
        this._clearTimer(this._verifyDeadline);
        this._verifyDeadline = null;
        this._clearTimer(this._p2pDeadline);
        this._p2pDeadline = null;
        this.selectedPath = PATH_P2P;
        this.state = 'playing_p2p';
        this.p2pState.done = true;
        // P2P is proven on-screen; drop edge to actually save the bandwidth.
        this._stopEdge();
        this._emit('p2p_committed');
    }

    _revertToEdge(reason) {
        if (this._terminal() || this.state !== 'p2p_trial') return;
        this._cancelVerifyPoll?.();
        this._cancelVerifyPoll = null;
        this._clearTimer(this._verifyDeadline);
        this._verifyDeadline = null;
        this.p2pState.done = true;
        this.p2pState.failed = true;
        this.selectedPath = PATH_EDGE;
        this.state = 'playing_edge';
        this._emit('p2p_reverted', { reason });
        this.onSelected({ path: PATH_EDGE, previousPath: PATH_P2P, reason });
        this._stopP2P();
    }

    _abandonP2P() {
        if (this.p2pState.done) return;
        this.p2pState.done = true;
        this._cancelMediaPoll?.();
        this._cancelMediaPoll = null;
        this._stopP2P();
    }

    _edgeFailed(error) {
        if (this._terminal() || this.edgeState.failed) return;
        this.edgeState.failed = true;
        this._emit('edge_failed', { error: errMessage(error) });
        // Edge is irrelevant once P2P has committed. While P2P is mid-trial the
        // verify poll may still commit (or revert - which will then re-fail
        // here with edge already flagged). Otherwise edge was the guaranteed
        // path and it is gone: playback can no longer be promised.
        if (this.state === 'playing_p2p' || this.state === 'p2p_trial') return;
        this._fail(new Error('edge playback path is unavailable'));
    }

    _p2pFailed(error) {
        if (this._terminal()) return;
        // Committed P2P dropping mid-stream is the one case where edge is gone
        // (it was torn down to save bandwidth). Restart it - a brief edge
        // reconnect beats a dead stream, and never degrading playback is the
        // whole point of keeping edge as the default.
        if (this.state === 'playing_p2p') {
            this._emit('p2p_failed', { error: errMessage(error) });
            this._stopP2P();
            this._restartEdge('p2p_runtime_failure');
            return;
        }
        if (this.p2pState.done) return;
        this.p2pState.done = true;
        this.p2pState.failed = true;
        this._cancelMediaPoll?.();
        this._cancelMediaPoll = null;
        this._cancelVerifyPoll?.();
        this._cancelVerifyPoll = null;
        this._clearTimer(this._verifyDeadline);
        this._verifyDeadline = null;
        this._emit('p2p_failed', { error: errMessage(error) });
        // If P2P failed while on trial (on-screen), fall back to edge, which was
        // never stopped. Otherwise edge just keeps playing, untouched.
        if (this.state === 'p2p_trial') {
            this.selectedPath = PATH_EDGE;
            this.state = 'playing_edge';
            this.onSelected({ path: PATH_EDGE, previousPath: PATH_P2P, reason: 'p2p_failed' });
        }
        this._stopP2P();
    }

    // Bring edge back after a committed P2P dropped. P2P is already marked done
    // so the reconnected edge is not re-upgraded to the dead peer.
    _restartEdge(reason) {
        this.selectedPath = null;
        this.state = 'reconnecting_edge';
        this.edgeState = { ready: false, decoding: false, failed: false };
        this._clearTimer(this._p2pDeadline);
        this._p2pDeadline = null;
        this._emit('edge_restarting', { reason });
        this._startPath(this.edgePath, {
            onReady: () => this._edgeReady(),
            onFailed: (err) => this._edgeFailed(err),
        });
    }

    _fail(error) {
        if (this.failureReported) return;
        this.failureReported = true;
        this._teardownPolls();
        this._clearTimers();
        this.state = 'failed';
        this._emit('failed', { error: errMessage(error) });
        this.onFailed(error);
    }

    _terminal() {
        return this.state === 'stopped' || this.state === 'failed';
    }

    _stopEdge() { try { this.edgePath.stop?.(); } catch { /* best-effort */ } }
    _stopP2P() { try { this.p2pPath.stop?.(); } catch { /* best-effort */ } }

    _teardownPolls() {
        this._cancelMediaPoll?.();
        this._cancelMediaPoll = null;
        this._cancelEdgeDecodePoll?.();
        this._cancelEdgeDecodePoll = null;
        this._cancelVerifyPoll?.();
        this._cancelVerifyPoll = null;
    }

    _setTimeout(callback, delay) {
        const timer = this.clock.setTimeout(() => { this._timers.delete(timer); callback(); }, delay);
        this._timers.add(timer);
        return timer;
    }

    _clearTimer(timer) {
        if (timer == null) return;
        this.clock.clearTimeout(timer);
        this._timers.delete(timer);
    }

    _clearTimers() {
        for (const timer of this._timers) this.clock.clearTimeout(timer);
        this._timers.clear();
    }

    // Polls the given PC's inbound-rtp video report until `predicate` holds
    // (-> onMatch), then stops. Returns a canceller. Timeouts are handled by
    // the caller's own deadline timer, not here, so this stays a pure "wait
    // until true" and testing a revert only needs to fire that one timer.
    _pollInbound(getPc, predicate, onMatch) {
        let stopped = false;
        const tick = async () => {
            if (stopped || this._terminal()) return;
            const pc = getPc();
            let matched = false;
            if (pc && typeof pc.getStats === 'function') {
                const stats = await pc.getStats().catch(() => null);
                if (stats) {
                    for (const report of stats.values()) {
                        if (report.type === 'inbound-rtp' && report.kind === 'video' && predicate(report, pc)) {
                            matched = true;
                            break;
                        }
                    }
                }
            }
            if (stopped || this._terminal()) return;
            if (matched) { onMatch(); return; }
            this.clock.setTimeout(tick, this.pollIntervalMs);
        };
        tick();
        return () => { stopped = true; };
    }

    _emit(event, details = {}) {
        this.onTelemetry({ event, at: this.clock.now(), ...details });
    }
}

function errMessage(error) {
    return error instanceof Error ? error.message : String(error);
}

exports["PlaybackRaceController"] = PlaybackRaceController;
};

__modules["/playback-paths.mjs"] = function (module, exports, __require) {
const { applyPlayoutBuffer } = __require("/buffer-config.mjs");
const { MediaMTXWebRTCReader } = __require("/ppplayer.mjs");
const { attachPassthroughTransform } = __require("/sei-timestamp.mjs");

// UDP-only ICE for the P2P playback leg; see the same helpers in ppplayer.mjs.
function iceCandidateTransport(value) {
    const text = String(value || '');
    const rest = text.startsWith('a=candidate:')
        ? text.slice('a=candidate:'.length)
        : text;
    return (rest.split(' ')[2] || '').toLowerCase();
}

function preferUdpSdp(sdp, label) {
    const text = String(sdp || '');
    const lines = text.split('\r\n');
    let udp = 0;
    let tcp = 0;
    for (const line of lines) {
        if (!line.startsWith('a=candidate:')) continue;
        const transport = iceCandidateTransport(line);
        if (transport === 'udp') udp++;
        else if (transport === 'tcp') tcp++;
    }
    if (udp === 0) {
        // No UDP at all (or no candidates in this SDP): keep TCP and allow
        // non-UDP trickle so the session can still connect.
        if (tcp > 0) {
            console.warn(`[${label}] No UDP candidate; falling back to TCP (${tcp} TCP candidate(s))`);
        }
        return { sdp: text, allowTcp: true };
    }
    let dropped = 0;
    const kept = [];
    for (const line of lines) {
        if (line.startsWith('a=candidate:') && iceCandidateTransport(line) !== 'udp') {
            dropped++;
            continue;
        }
        kept.push(line);
    }
    if (dropped > 0) {
        console.warn(`[${label}] UDP preferred: kept ${udp} UDP candidate(s), ` +
            `discarded ${dropped} non-UDP (TCP) candidate(s)`);
    }
    return { sdp: kept.join('\r\n'), allowTcp: false };
}

function preferH264(transceiver) {
    if (!transceiver || typeof transceiver.setCodecPreferences !== 'function') return;
    const caps = (typeof RTCRtpReceiver !== 'undefined' && RTCRtpReceiver.getCapabilities?.('video')) ||
        (typeof RTCRtpSender !== 'undefined' && RTCRtpSender.getCapabilities?.('video')) || null;
    const codecs = (caps?.codecs || []).filter((codec) =>
        String(codec?.mimeType || '').toLowerCase().includes('h264'));
    if (codecs.length === 0) return;
    try { transceiver.setCodecPreferences(codecs); } catch { /* keep browser defaults */ }
}

// Two playback legs for a p2p-connect decision, driven by
// PlaybackRaceController's edge-primary + verified-P2P-upgrade model:
//   * EdgeWHEPPath is the default. It reports `onReady` the moment its WHEP
//     session connects; the controller hands it straight to the on-screen
//     <video>, which is what drives its decode. No off-screen decode probing -
//     an off-screen sink does not decode in Chrome anyway (see the controller).
//   * P2PPlaybackPath is the background bandwidth optimization. It reports
//     `onNegotiated` once its media track lands; the controller then watches
//     its PeerConnection's transport stats (packetsReceived) to tell whether
//     media is actually arriving before ever putting it on screen.
// Both report `onFailed`; neither decides anything itself.

class EdgeWHEPPath {
    // ReaderClass stays injectable for the tests, but defaults to the imported
    // SDK reader - nothing assigns window.MediaMTXWebRTCReader since the move
    // to ES modules.
    constructor({ url, ReaderClass = MediaMTXWebRTCReader, bufferMs = null }) {
        this.url = url;
        this.ReaderClass = ReaderClass;
        this.bufferMs = bufferMs;
        this.reader = null;
        this.stream = null;
    }

    start({ onReady, onFailed }) {
        this.reader = new this.ReaderClass({
            url: this.url,
            platform: true,
            maxBitrate: 5000,
            // Deliberately no insertableStreams: the race path does not read the
            // SEI, so it must NOT enable the encoded transform - enabling it
            // without consuming it freezes decode (framesDecoded stays 0, black
            // screen). See ppplayer.mjs's encodedInsertableStreams comment.
            onTrack: (event) => {
                this.stream = event.streams[0] || this.stream;
                // Receivers only exist once a track has arrived, so this is the
                // earliest point the buffer length can be set.
                if (this.bufferMs !== null) applyPlayoutBuffer(this.pc, this.bufferMs);
                console.log(`[P2P] edge onTrack: kind=${event.track?.kind} stream=${Boolean(this.stream)}`);
            },
            onConnected: () => {
                // Edge is the guaranteed default path: as soon as it connects it
                // is handed to the on-screen <video> (the controller's
                // onSelected), which is what actually drives decode.
                console.log('[P2P] edge connected - handing to the visible player');
                onReady?.({ stream: this.stream });
            },
            onError: onFailed,
        });
    }

    // Retained as a no-op so main.js's onSelected can call it unconditionally
    // across an edge<->P2P switch. There is no longer any off-screen decode
    // sink to release (edge decodes on the visible element).
    releaseDecodeSink() {}

    stop() {
        this.reader?.close();
        this.reader = null;
    }

    get pc() { return this.reader?.pc || null; }
    get sessionId() { return this.reader?.sessionId || null; }
}

class P2PPlaybackPath {
    constructor({ session, WebSocketClass = globalThis.WebSocket, PeerConnectionClass = globalThis.RTCPeerConnection, bufferMs = null, insertableStreams = false, onVideoReceiver = null, maxBitrateKbps = 0 }) {
        this.session = session;
        this.WebSocketClass = WebSocketClass;
        this.PeerConnectionClass = PeerConnectionClass;
        this.bufferMs = bufferMs;
        // The publisher advertises every H264 Simulcast layer over the
        // signaling channel, but the P2P peer default is layer 0 (the full
        // 5000 kbps layer). There is no server-side ABR on the P2P leg, so a
        // constrained direct link would carry the top layer forever. Pick the
        // best layer within this budget when the layer list arrives.
        this.maxBitrateKbps = maxBitrateKbps;
        this.selectedLayerId = null;
        // Opt-in encoded transform. The P2P leg carries the same OBS
        // abs-timestamp SEI the edge path reads: ppobs stamps it into every
        // encoded packet before obs-webrtc's Data() forwards packet->data
        // verbatim, so enabling this and letting onVideoReceiver consume it
        // turns the displayed P2P Delay from an RTT/jitter estimate into a
        // real measurement. Enabling it WITHOUT a consumer freezes decode, so
        // the caller must pass onVideoReceiver whenever this is true - see
        // ppplayer.mjs's encodedInsertableStreams comment.
        this.insertableStreams = insertableStreams;
        this.onVideoReceiver = onVideoReceiver;
        this.ws = null;
        this.pc = null;
        this.stream = null;
        this.onNegotiated = null;
        this.onFailed = null;
        this.onSignal = null;
        this.negotiated = false;
        this.pendingCandidates = [];
        // TCP is accepted only when the remote answer had no UDP candidate.
        this.allowTcpRemoteCandidates = false;
        this.stopped = false;
        this.seq = 0;
    }

    start({ onNegotiated, onFailed, onSignal }) {
        this.onNegotiated = onNegotiated;
        this.onFailed = onFailed;
        this.onSignal = onSignal;
        this.onSignal?.({ type: 'ws-connecting', url: this.session.signalUrl });
        this.ws = new this.WebSocketClass(this.session.signalUrl, [
            'ppcdn-p2p-v1', `ppcdn-token.${this.session.token}`,
        ]);
        this.ws.onopen = () => this.onSignal?.({ type: 'ws-open' });
        this.ws.onmessage = (event) => this.#onSignal(JSON.parse(event.data));
        this.ws.onerror = () => this.#fail(new Error('P2P signaling failed'));
        this.ws.onclose = () => { if (!this.stopped) this.#fail(new Error('P2P signaling closed')); };
    }

    async #onSignal(message) {
        if (this.stopped) return;
        // Every inbound signaling message is forwarded to onSignal (as-is) so
        // the caller can log/trace the handshake; the method only acts on the
        // ones that drive negotiation.
        this.onSignal?.(message);
        if (message.type === 'ready') {
            await this.#createOffer();
        } else if (message.type === 'answer' && message.sessionId === this.session.sessionId) {
            // TEMPORARY (2026-09-30): dump the P2P answer SDP for the
            // "connects but 0 frames" diagnosis - remove once understood.
            const answer = preferUdpSdp(message.sdp, 'P2P ICE');
            this.allowTcpRemoteCandidates = answer.allowTcp;
            if (playbackDebug) console.log('[P2P-SDP] remote answer:\n' + answer.sdp);
            await this.pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
            this.onSignal?.({ type: 'remote-description-set' });
            for (const candidate of this.pendingCandidates) {
                if (this.allowTcpRemoteCandidates ||
                    iceCandidateTransport(candidate.candidate) === 'udp') {
                    await this.pc.addIceCandidate(candidate);
                }
            }
            this.pendingCandidates = [];
        } else if (message.type === 'ice' && message.sessionId === this.session.sessionId) {
            if (!message.candidate) return;
            if (this.pc.remoteDescription &&
                !this.allowTcpRemoteCandidates &&
                iceCandidateTransport(message.candidate.candidate) !== 'udp') {
                console.log('[P2P ICE] UDP preferred: ignoring non-UDP remote candidate');
                return;
            }
            if (this.pc.remoteDescription) await this.pc.addIceCandidate(message.candidate);
            else this.pendingCandidates.push(message.candidate);
        } else if (message.type === 'layers' && message.sessionId === this.session.sessionId) {
            this.#selectLayerForBudget(message.layers);
        } else if (message.type === 'error') {
            this.#fail(new Error(message.reason || 'P2P signaling rejected'));
        }
    }

    // The publisher's P2P peer starts on layer 0 (the full-resolution layer)
    // and only changes when the viewer asks. The edge leg has a server-side
    // ABR controller; this direct leg does not, so select a layer that fits a
    // fixed budget once the publisher advertises the ladder.
    #selectLayerForBudget(layers) {
        const videos = (Array.isArray(layers) ? layers : [])
            .filter((layer) => layer && Number.isFinite(Number(layer.bitrate)));
        if (videos.length === 0) return;

        const sorted = videos.slice().sort((a, b) => Number(a.bitrate) - Number(b.bitrate));
        const budgetBps = Number(this.maxBitrateKbps) > 0 ? Number(this.maxBitrateKbps) * 1000 : 0;
        let target = budgetBps > 0 ? sorted.filter((layer) => Number(layer.bitrate) <= budgetBps).pop() : null;
        // Every advertised layer is above the budget: take the lowest rather
        // than falling back to the top layer and reproducing the congestion.
        if (!target) target = budgetBps > 0 ? sorted[0] : sorted[sorted.length - 1];
        if (!target || target.id === undefined || target.id === null) return;
        if (this.selectedLayerId === target.id) return;

        this.selectedLayerId = target.id;
        console.log(`[P2P] selecting layer ${target.id} (${Math.round(Number(target.bitrate) / 1000)} kbps, ${target.width}x${target.height}) for budget ${this.maxBitrateKbps || 'none'} kbps`);
        this.#send({ type: 'select_layer', layer: Number(target.id) });
    }

    async #createOffer() {
        const pcConfig = { iceServers: [{ urls: PLATFORM_STUN_URL }] };
        if (this.insertableStreams) pcConfig.encodedInsertableStreams = true;
        this.pc = new this.PeerConnectionClass(pcConfig);
        this.onSignal?.({ type: 'pc-created', iceServers: [PLATFORM_STUN_URL] });
        const videoTransceiver = this.pc.addTransceiver('video', { direction: 'recvonly' });
        preferH264(videoTransceiver);
        this.pc.addTransceiver('audio', { direction: 'recvonly' });
        this.pc.ontrack = (event) => {
            // The publisher (libdatachannel) may negotiate the track without a
            // media-level msid and emit only the SSRC-level msid, so some
            // browsers surface an empty event.streams and `event.streams[0]`
            // is undefined. Attaching that to <video> leaves it permanently
            // black with no error, so fall back to a MediaStream built from
            // the track (absorbed from p2player's p2p-path.mjs).
            if (event.streams[0]) {
                this.stream = event.streams[0];
            } else if (event.track && typeof globalThis.MediaStream === 'function') {
                if (!this.stream) this.stream = new globalThis.MediaStream();
                if (!this.stream.getTracks().includes(event.track)) {
                    this.stream.addTrack(event.track);
                }
            }
            this.onSignal?.({ type: 'track', kind: event.track?.kind, streamId: event.streams[0]?.id || null });
            // Hand the video receiver to the caller so it can attach the
            // encoded-streams consumer (the OBS abs-timestamp SEI reader) that
            // insertableStreams requires - see ppplayer.mjs.
            if (event.track?.kind === 'video' && event.receiver) {
                this.onVideoReceiver?.(event.receiver);
            }
            // Same encodedInsertableStreams requirement as the edge path: the
            // P2P PC enables it for the video SEI reader, which also holds the
            // audio receiver until its encoded stream is consumed. Pump it
            // through unchanged so the decoder gets the Opus frames.
            if (event.track?.kind === 'audio' && event.receiver && this.insertableStreams) {
                if (attachPassthroughTransform(event.receiver)) {
                    console.log('[EncodedStreams] P2P audio passthrough attached');
                }
            }
            // Same as the Edge path: receivers exist only once a track lands.
            if (this.bufferMs !== null) applyPlayoutBuffer(this.pc, this.bufferMs);
            // The PeerConnection and stream now exist; hand off to the
            // controller, which watches transport stats before deciding whether
            // this leg is worth putting on screen. Fire once.
            if (!this.negotiated) {
                this.negotiated = true;
                this.onNegotiated?.({ stream: this.stream });
            }
        };
        this.pc.onicecandidate = (event) => {
            if (event.candidate) {
                // TCP candidates are kept: they are only usable when the
                // remote answer had no UDP candidate (see preferUdpSdp).
                this.onSignal?.({ type: 'local-candidate', candidate: event.candidate.candidate });
                this.#send({ type: 'ice', candidate: event.candidate.toJSON() });
            } else {
                this.onSignal?.({ type: 'local-candidate', candidate: null });
            }
        };
        this.pc.oniceconnectionstatechange = () => this.onSignal?.({ type: 'iceconnectionstate', value: this.pc.iceConnectionState });
        this.pc.onicegatheringstatechange = () => this.onSignal?.({ type: 'icegatheringstate', value: this.pc.iceGatheringState });
        this.pc.onsignalingstatechange = () => this.onSignal?.({ type: 'signalingstate', value: this.pc.signalingState });
        this.pc.onconnectionstatechange = () => {
            this.onSignal?.({ type: 'connectionstate', value: this.pc.connectionState });
            if (this.pc.connectionState === 'failed' || this.pc.connectionState === 'closed') this.#fail(new Error('P2P connection failed'));
        };
        const offer = await this.pc.createOffer();
        await this.pc.setLocalDescription(offer);
        // Send every local candidate; the answerer applies the same
        // UDP-preferred policy. If its answer has no UDP, TCP is used.
        const offerSdp = offer.sdp;
        // TEMPORARY (2026-09-30): dump the P2P offer SDP for the
        // "connects but 0 frames" diagnosis - remove once understood.
        if (playbackDebug) console.log('[P2P-SDP] local offer:\n' + offerSdp);
        this.onSignal?.({ type: 'offer-created', sdpLength: offerSdp.length });
        this.#send({ type: 'offer', sdp: offerSdp });
    }

    #send(message) {
        this.seq += 1;
        this.ws.send(JSON.stringify({ v: 1, seq: this.seq, sentAt: Date.now(), sessionId: this.session.sessionId, ...message }));
    }

    #fail(error) {
        if (!this.stopped) this.onFailed?.(error);
    }

    // No-op, mirroring EdgeWHEPPath (see there) - kept for main.js onSelected.
    releaseDecodeSink() {}

    stop(reason = 'stopped') {
        if (this.stopped) return;
        this.stopped = true;
        if (this.ws?.readyState === this.WebSocketClass.OPEN) this.#send({ type: 'close', reason });
        this.ws?.close();
        this.pc?.close();
    }
}

exports["EdgeWHEPPath"] = EdgeWHEPPath;
exports["P2PPlaybackPath"] = P2PPlaybackPath;
};

__modules["/buffer-config.mjs"] = function (module, exports, __require) {
// Playout buffer length is a purely local playback-side knob: it tells the
// browser's jitter buffer how many milliseconds of media to hold before
// rendering, trading latency for resilience to network jitter. ppcenter is
// not involved — there's nothing to negotiate, so this never goes into the
// /v1/play/requests body, only into the RTCRtpReceiver once a track exists
// (see playback-paths.mjs).
const MIN_BUFFER_MS = 50;
const MAX_BUFFER_MS = 1000;

// Default browser jitter-buffer target for both audio and video receivers.
const DEFAULT_BUFFER_MS = 200;

// parseBufferMs reads the raw "bufferMs" query value and clamps it into the
// supported [50, 1000] range. Missing/invalid input returns null rather than
// silently substituting a guessed default — callers that care about "was a
// buffer length requested at all" (e.g. deciding whether to touch
// playoutDelayHint and override the browser's own adaptive default) need to
// tell that apart from "requested 50 and got clamped to 50".
function parseBufferMs(rawValue) {
    if (rawValue === null || rawValue === undefined || rawValue === '') return null;
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) return null;
    return clampBufferMs(parsed);
}

function clampBufferMs(ms) {
    return Math.min(MAX_BUFFER_MS, Math.max(MIN_BUFFER_MS, ms));
}

// playoutDelayHint (RTCRtpReceiver) is expressed in seconds, not ms.
function bufferMsToPlayoutDelaySeconds(bufferMs) {
    return bufferMs / 1000;
}

// applyPlayoutBuffer pushes bufferMs onto every receiver on pc and reports
// which API actually accepted it, so a caller can tell "applied" apart from
// "this browser ignores the knob entirely" instead of assuming it worked.
//
// Two APIs exist, tried in this order:
//   - jitterBufferTarget: the standardized one (WebRTC Extensions), in ms.
//   - playoutDelayHint: Chrome's older non-standard property, in seconds.
// Chromium-based browsers support at least one; browsers that expose
// neither keep their own adaptive buffer and this returns null. Returns
// null too when pc has no receivers yet - tracks arrive asynchronously, so
// callers apply this on the track event rather than right after connecting -
// and when bufferMs is null/undefined, i.e. no length was requested: that is
// "leave the browser's adaptive buffer alone", and must not be confused with
// clampBufferMs's floor of 50.
function applyPlayoutBuffer(pc, bufferMs) {
    if (!pc || typeof pc.getReceivers !== 'function') return null;
    if (bufferMs === null || bufferMs === undefined) return null;
    const clamped = clampBufferMs(bufferMs);
    let usedStandard = false;
    let usedLegacy = false;
    for (const receiver of pc.getReceivers()) {
        if (!receiver) continue;
        try {
            if ('jitterBufferTarget' in receiver) {
                receiver.jitterBufferTarget = clamped;
                usedStandard = true;
                continue;
            }
        } catch { /* Try the legacy property if the browser rejects the target. */ }
        try {
            if ('playoutDelayHint' in receiver) {
                receiver.playoutDelayHint = bufferMsToPlayoutDelaySeconds(clamped);
                usedLegacy = true;
            }
        } catch { /* Leave this receiver on the browser's adaptive buffer. */ }
    }
    if (usedStandard) return 'jitterBufferTarget';
    if (usedLegacy) return 'playoutDelayHint';
    return null;
}

exports["MIN_BUFFER_MS"] = MIN_BUFFER_MS;
exports["MAX_BUFFER_MS"] = MAX_BUFFER_MS;
exports["DEFAULT_BUFFER_MS"] = DEFAULT_BUFFER_MS;
exports["parseBufferMs"] = parseBufferMs;
exports["clampBufferMs"] = clampBufferMs;
exports["bufferMsToPlayoutDelaySeconds"] = bufferMsToPlayoutDelaySeconds;
exports["applyPlayoutBuffer"] = applyPlayoutBuffer;
};

__modules["/nat-probe.mjs"] = function (module, exports, __require) {
// Gather the best non-mDNS candidate using the same STUN server as playback.
async function gatherNatProbe({ signal } = {}) {
    if (signal?.aborted) return null;
    const pc = new RTCPeerConnection({
        iceServers: [{ urls: PLATFORM_STUN_URL }],
        iceTransportPolicy: 'all',
    });
    const candidates = [];
    let done, timer;
    try {
        await new Promise((resolve, reject) => {
            done = resolve;
            signal?.addEventListener('abort', done, { once: true });
            timer = setTimeout(done, 5000);
            pc.onicecandidate = ({ candidate }) => {
                if (!candidate) return done();
                candidates.push(candidate);
                // IPv4 srflx is top-ranked; otherwise wait for gathering to finish.
                const parts = candidate.type === 'srflx' ? candidateParts(candidate) : null;
                if (parts?.port && !parts.ip.includes(':')) done();
            };
            pc.createDataChannel('probe');
            pc.createOffer().then(offer => pc.setLocalDescription(offer)).catch(reject);
        });
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        pc.close();
    }
    if (signal?.aborted) return null;

    const chosen = pickProbeCandidate(candidates);
    if (!chosen) return null;

    // A server-reflexive address means we are behind a NAT whose exact type
    // the browser cannot see (it can't tell full-cone from port-restricted),
    // so report the conservative "restricted". A real (non-mDNS) host address
    // means the machine is directly reachable.
    return {
        natType: chosen.type === 'srflx' ? 'restricted' : 'public',
        publicIp: chosen.ip,
        publicPort: chosen.port,
        // The client's public IPv4 (empty for IPv6) so the caller can include
        // it in its pull-stream report without re-deriving it from the
        // candidate.
        ipv4: /^\d{1,3}(\.\d{1,3}){3}$/.test(chosen.ip || '') ? chosen.ip : '',
    };
}

// Remote half of the probe: report a gathered candidate to ppcenter and return
// its probe handle. Needs the viewer token for the Authorization header, so it
// runs after the token is available (gatherNatProbe itself does not). Returns
// null when there was nothing usable to report or the submission failed.
async function submitNatProbe({ ppcenter, appId, txTime, txSecret, clientId, streamName, kind, gathered, signal }) {
    if (!gathered) return null;

    const body = {
        // kind is explicit: the viewer's probe is a "player" observation even
        // though it still carries streamName, which ppcenter needs only to
        // verify the viewer token (the token is signed over appId/streamName).
        kind: kind || (streamName ? 'publisher' : 'player'),
        clientId,
        natType: gathered.natType,
        publicIp: gathered.publicIp,
        publicPort: gathered.publicPort,
    };
    if (streamName) body.streamName = streamName;
    if (appId) body.appId = appId;

    const headers = {
        'Content-Type': 'application/json',
    };
    if (txTime && txSecret && appId) {
        headers['Authorization'] = `Bearer ${appId}:${txTime}:${txSecret}`;
    }

    try {
        const resp = await fetch(new URL('/v1/nat/probe', ppcenter).toString(), {
            method: 'POST',
            signal,
            headers,
            body: JSON.stringify(body),
        });
        if (!resp.ok) return null;
        const data = await resp.json();
        // Carry the client's public IPv4 alongside the ppcenter response
        // fields (probeId etc.) so existing callers are unaffected.
        return Object.assign({}, data, { ipv4: gathered.ipv4 });
    } catch {
        return null;
    }
}

async function probeNATAndSubmit(opts) {
    const gathered = await gatherNatProbe(opts);
    return submitNatProbe({ ...opts, gathered });
}

// Chrome mDNS-obfuscates host candidates to "<uuid>.local" - a name the
// server cannot dial - and ICE candidate .address is not always present, so
// take a real IP literal from either field and never report a hostname.
function normalizeIp(value) {
    if (!value) return '';
    let ip = String(value).trim();
    if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1); // IPv6 literal
    if (ip.toLowerCase().endsWith('.local')) return '';
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip;
    if (ip.includes(':')) return ip; // IPv6
    return '';
}

function candidateParts(candidate) {
    const fromAddress = normalizeIp(candidate.address);
    if (fromAddress) return { ip: fromAddress, port: Number(candidate.port) || 0 };
    const parts = String(candidate.candidate || '').split(' ');
    for (let i = 4; i < parts.length - 1; i++) {
        const ip = normalizeIp(parts[i]);
        if (ip) return { ip, port: parseInt(parts[i + 1], 10) || 0 };
    }
    return null;
}

// Prefer what the far side can actually reach: IPv4 server-reflexive, then
// any server-reflexive, then a real (non-mDNS) host address.
function pickProbeCandidate(candidates) {
    const resolved = [];
    for (const candidate of candidates) {
        const parts = candidateParts(candidate);
        if (parts && parts.port > 0) resolved.push({ ...parts, type: candidate.type });
    }
    const rank = (c) => {
        const ipv4 = !c.ip.includes(':');
        if (c.type === 'srflx' && ipv4) return 0;
        if (c.type === 'srflx') return 1;
        if (ipv4) return 2;
        return 3;
    };
    resolved.sort((a, b) => rank(a) - rank(b));
    return resolved[0] || null;
}

exports["gatherNatProbe"] = gatherNatProbe;
exports["submitNatProbe"] = submitNatProbe;
exports["probeNATAndSubmit"] = probeNATAndSubmit;
};

__modules["/obs-timestamp.mjs"] = function (module, exports, __require) {
// PLY-013: consume the absolute timestamp ppobs embeds per frame and turn it
// into an end-to-end delay, using the PLY-014-calibrated clock from
// time-sync.mjs instead of raw Date.now(). ppobs embeds the timestamp
// directly in the codec bitstream as a SEI (H.264/H.265) / metadata OBU
// (AV1) payload (ppobs/docs/obs-abs-timestamp-protocol.md §2) - this works
// uniformly across RTMP/ERTMP, SRT, and WHIP ingest since it's part of the
// bitstream itself, not a protocol-specific side channel.
//
// mmx extracts that SEI/OBU on whichever protocol the publisher used (see
// internal/servers/webrtc/sei_timestamp.go for WHIP, internal/protocols/rtmp
// and internal/protocols/mpegts's to_stream.go for RTMP/SRT) and
// re-broadcasts it to WHEP readers as a `{"type":"OBS_TIMESTAMP",
// "data":{"timestamp":<ms>}}` envelope over the same ABR control WebSocket
// ppplayer's MMXControlClient already opens (ppplayer.mjs), not a new
// channel. isValidObsTimestampMessage validates the already-JSON.parsed
// `data` object regardless of which ingest protocol produced it.
//
// Scope note: this only ever fires for the edge path today (SEI read via
// WebCodecs Insertable Streams - see sei-timestamp.js - covers the direct
// P2P PeerConnection case for Chromium browsers instead); the P2P path for
// other browsers relies on RTCP RTT (see docs/tech/P2P-latency-measurement.md §4).

function isValidObsTimestampMessage(msg) {
    return !!msg
        && typeof msg === 'object'
        && Number.isFinite(msg.timestamp)
        && msg.timestamp > 0;
}

// nowMs must already be offset-corrected (TimeSync#now()); passing the
// raw/uncorrected clock defeats the entire point of PLY-014 and is how the
// original proposal ended up with spurious negative delays. null in ⇒ null
// out: the caller must not report anything before calibration completes.
function computeDelayMs(nowMs, timestampMs) {
    if (nowMs === null || nowMs === undefined) return null;
    if (!Number.isFinite(timestampMs)) return null;
    return nowMs - timestampMs;
}

exports["isValidObsTimestampMessage"] = isValidObsTimestampMessage;
exports["computeDelayMs"] = computeDelayMs;
};

__modules["/catchup-controller.mjs"] = function (module, exports, __require) {
// Live-edge catch-up: decides when the measured end-to-end delay (see
// main.js's lastP2PDelayMs/reportP2PDelay) has drifted far enough above a
// target that the player should actively drain it, rather than only shrinking
// how much delay gets added going forward (which is all lowering SRTLatency or
// the playout buffer does).
//
// This used to actuate through video.playbackRate, which does not work: the
// element's source is a MediaStream, and for a MediaStream the rate is
// ignored. Measured in Chromium - assigning 2.0 leaves playbackRate reading
// back as 1, and currentTime keeps advancing at exactly wall clock - so every
// "catching up 1.05x" this reported was cosmetic and no delay was ever
// drained. Seeking and frame-dropping are equally unavailable for the same
// reason: a live MediaStream has no seekable timeline to move within.
//
// The one lever a browser does expose is the jitter buffer's target delay
// (jitterBufferTarget / playoutDelayHint), so the controller no longer
// actuates anything itself: it decides, and the caller supplies an `onCatchUp`
// actuator that lowers the pinned playout buffer while catch-up is engaged and
// restores it afterwards. With no actuator - which is the default, because a
// browser left on its own adaptive jitter buffer already drains excess delay
// by itself (see buffer-config.mjs) - the controller reports itself
// unavailable instead of claiming to be catching up.

// Hysteresis band: only speed up once delay exceeds target+HIGH, only
// return to 1.0x once it drops back under target+LOW. The gap between the
// two stops the controller from flapping rate right at a single threshold
// when delay hovers near it.
// Engages at DEFAULT_TARGET_MS + HIGH_MARGIN_MS = 1000ms (SRT-ingested h264 sits
// near 650ms on the edge path, which made 650ms flap permanently).
const DEFAULT_TARGET_MS = 850;
const HIGH_MARGIN_MS = 150; // engage catch-up above target+150ms
const LOW_MARGIN_MS = 50; // disengage below target+50ms

// A delay reading over this far above target would need several minutes of
// 1.05x to drain - almost certainly a stale/misdetected value (e.g. right
// after a reconnect) rather than something worth chasing at a barely
// perceptible rate. Leave it to buffering/reconnect logic instead of
// running hot indefinitely.
const MAX_CHASEABLE_EXCESS_MS = 5000;

class CatchUpController {
    // onCatchUp(engaged) is the actuator: called only when the decision
    // changes, with true to start draining and false to stop. It must return
    // true from an engage call when it actually did something; anything else
    // means "nothing to drain right now" and leaves the controller
    // disengaged. Leave it unset and the controller is inert - see the module
    // comment for why that is the right default.
    constructor(video, { targetMs = DEFAULT_TARGET_MS, onCatchUp = null } = {}) {
        this.video = video;
        this.targetMs = targetMs;
        this.onCatchUp = onCatchUp;
        this.catchingUp = false;
        this.enabled = true;
    }

    setTargetMs(targetMs) {
        this.targetMs = targetMs;
    }

    setEnabled(enabled) {
        this.enabled = enabled;
        if (!enabled) this._setCatchUp(false);
    }

    // Called once a second from main.js's updateStats() with the same
    // delayMs it displays as P2P Delay. Pass null/undefined when no fresh,
    // plausible reading exists (e.g. clock not yet calibrated) - the
    // controller holds its last rate rather than guessing.
    update(delayMs) {
        if (!this.enabled || delayMs === null || delayMs === undefined || !Number.isFinite(delayMs)) return;

        // Only safe to change rate while media is actually advancing.
        // readyState < 2 (HAVE_CURRENT_DATA) or an explicit pause/seek means
        // the browser is already stalled/not rendering - forcing playbackRate
        // here doesn't help and fights whatever recovery it's doing on its
        // own once it resumes.
        if (this.video.paused || this.video.seeking || this.video.readyState < 2) {
            this._setCatchUp(false);
            return;
        }

        const excess = delayMs - this.targetMs;

        if (excess > MAX_CHASEABLE_EXCESS_MS) {
            this._setCatchUp(false);
            return;
        }

        if (!this.catchingUp && excess > HIGH_MARGIN_MS) {
            this._setCatchUp(true);
        } else if (this.catchingUp && excess < LOW_MARGIN_MS) {
            this._setCatchUp(false);
        }
    }

    // Called on stopStream()/new session so a leftover engaged state doesn't
    // carry into the next play click before the first update() tick corrects it.
    reset() {
        this._setCatchUp(false);
    }

    _setCatchUp(engaged) {
        if (this.catchingUp === engaged) return;

        if (engaged) {
            // Engage only once the actuator confirms it did something. An
            // absent or declining actuator must leave catchingUp false:
            // reporting a state with no effect behind it is exactly what the
            // playbackRate version did for its whole life.
            if (!this.onCatchUp || this.onCatchUp(true) !== true) return;
            this.catchingUp = true;
            return;
        }

        this.catchingUp = false;
        if (this.onCatchUp) this.onCatchUp(false);
    }
}

exports["DEFAULT_TARGET_MS"] = DEFAULT_TARGET_MS;
exports["CatchUpController"] = CatchUpController;
};

__modules["/stall-watchdog.mjs"] = function (module, exports, __require) {
// Detects the "receiving bytes but decoding nothing" stall seen when the
// server-side forward path (Origin -> Edge -> this WHEP session) survives a
// publisher restart in a state where RTP keeps arriving but the browser's
// decoder never produces a frame (getStats() shows videoKbps > 0 while
// framesPerSecond stays 0 indefinitely - see the 2026-09-16 OBS
// stop/restart incident). WebRTC's own reconnect machinery (ICE restart,
// PeerConnection connectionState) doesn't catch this because the
// connection itself never drops - only the media pipeline downstream of it
// gets stuck.
//
// The fix that's actually been observed to work is exactly what a user
// clicking Start does: tear the whole session down and renegotiate from
// scratch. This module only decides *when* to do that automatically -
// startStream() is what main.js already runs on a manual click.

// Long enough that a real ABR layer switch or a brief renegotiation blip
// (which also reads fps=0 for a tick or two while the new track spins up)
// doesn't false-positive. Short enough that "keeps spinning for tens of
// seconds" doesn't happen unattended.
const DEFAULT_STALL_SECONDS = 8;

// Below this, "fps=0" is indistinguishable from no video track actually
// being active (audio-only ABR mode, or the very first ticks before any
// video byte has arrived) - not a stall.
const MIN_VIDEO_KBPS_TO_COUNT = 20;

// After triggering, ignore updates for a while - the recovery itself goes
// through the same zero-fps state for a few seconds while it renegotiates,
// which must not immediately retrigger.
const COOLDOWN_SECONDS = 20;

class StallWatchdog {
    constructor({ stallSeconds = DEFAULT_STALL_SECONDS, onStall } = {}) {
        this.stallSeconds = stallSeconds;
        this.onStall = onStall;
        this.zeroFpsStreak = 0;
        this.cooldownRemaining = 0;
    }

    // Called once a second from updateStats() with the same videoKbps/fps
    // it already computes. isVideoActive is whether the current track is
    // actually meant to show a picture right now (not audio-only, not
    // paused) - the caller already tracks this via abrEngine/videoPaused.
    update(videoKbps, fps, isVideoActive) {
        if (this.cooldownRemaining > 0) {
            this.cooldownRemaining--;
            return;
        }

        if (!isVideoActive || videoKbps < MIN_VIDEO_KBPS_TO_COUNT) {
            this.zeroFpsStreak = 0;
            return;
        }

        if (fps > 0) {
            this.zeroFpsStreak = 0;
            return;
        }

        this.zeroFpsStreak++;
        if (this.zeroFpsStreak >= this.stallSeconds) {
            this.zeroFpsStreak = 0;
            this.cooldownRemaining = COOLDOWN_SECONDS;
            if (this.onStall) this.onStall();
        }
    }

    // A layer switch gets a fresh zero-FPS window: the old layer's stall
    // must not restart the session the instant the new layer is selected.
    // Keep the cooldown - that is what prevents a stuck session from
    // restart-looping.
    resetStreak() {
        this.zeroFpsStreak = 0;
    }

    reset() {
        this.zeroFpsStreak = 0;
        this.cooldownRemaining = 0;
    }
}

exports["StallWatchdog"] = StallWatchdog;
};

__modules["/lag-tracker.mjs"] = function (module, exports, __require) {
// Pull-side rebuffering tracker. A stall that lasts longer than the
// threshold counts as one lag event, and its full duration is added to the
// running lag total. main.js reports the totals on the viewer session
// (start/heartbeat/stop), ppcenter stores them on play_sessions, and the
// hourly aggregator derives a rebuffering rate = lagDuration / watchedDuration.
//
// A stall is driven by the <video> element's waiting/playing events: waiting
// fires when playback cannot advance because data is not available, playing
// when it resumes. A brief renegotiation or ABR layer switch also reads as
// waiting for a tick or two, which is exactly why sub-threshold stalls are
// dropped instead of counted.

const DEFAULT_LAG_THRESHOLD_MS = 2000;

class LagTracker {
    constructor({ thresholdMs = DEFAULT_LAG_THRESHOLD_MS } = {}) {
        this.thresholdMs = thresholdMs;
        this.reset();
    }

    // Called when playback is expected to be advancing but is not.
    beginStall(nowMs = Date.now()) {
        if (this.stalledSince === null) this.stalledSince = nowMs;
    }

    observeLowFps(isLow, buffering) {
        const started = isLow && !this.lowFpsActive;
        if (buffering && (this.lowFpsActive || isLow)) this.stallOverlapsLowFps = true;
        this.lowFpsActive = isLow;
        return started;
    }

    // Called when playback resumes. Returns true when this stall was counted
    // as a lag event (its duration reached the threshold).
    endStall(nowMs = Date.now()) {
        this.stallOverlapsLowFps = false;
        if (this.stalledSince === null) return false;
        const duration = nowMs - this.stalledSince;
        this.stalledSince = null;
        if (duration < this.thresholdMs) return false;
        this.count++;
        this.durationMs += duration;
        return true;
    }

    // Drop an in-progress stall without counting it (user pause/seek, teardown).
    cancelStall() {
        this.stalledSince = null;
        this.lowFpsActive = false;
        this.stallOverlapsLowFps = false;
    }

    reset() {
        this.count = 0;
        this.playbackStallCount = 0;
        this.durationMs = 0;
        this.cancelStall();
    }
}

exports["DEFAULT_LAG_THRESHOLD_MS"] = DEFAULT_LAG_THRESHOLD_MS;
exports["LagTracker"] = LagTracker;
};

__modules["/ppwebpublish.mjs"] = function (module, exports, __require) {
// Browser (web) publishing for PPCDN: capture getUserMedia in the page and
// push it to an Origin over WHIP, without installing a desktop client and
// without ever holding the appSecret.
//
// This is the client half of the design in
// docs/design/ppcdn-web-publish-design.zh-CN.md. The control plane
// (ppcenter) mints a short-lived WHIP bearer token for the page via a
// user-JWT-authenticated call (requestBrowserPublishSession); this module
// then opens one WHIP PeerConnection and keeps the token fresh.
//
// Codec decision: H264, not VP8. ppmmx's ABR ladder, its in-band SEI delay
// measurement and P2P are all H264/H265-only (see from_stream.go and
// sei_timestamp.go on the media side), and Chrome's default codec order puts
// VP8 first - so publish *must* call preferH264() before createOffer or the
// stream silently loses adaptive bitrate and end-to-end latency telemetry.
const { P2PAnswerer } = __require("/p2p-answerer.mjs");
const { gatherNatProbe } = __require("/nat-probe.mjs");
// H264 with packetization-mode=1 is ranked first because the node's SEI
// extractor decodes mode 1 (mode 0 would drop every fragmented SEI on a
// simulcast/IDR stream).

// preferH264Order reorders a capability list so the codecs the media plane
// can actually exploit come first: H264/packetization-mode=1, then H264/mode 0,
// then everything else (VP8/VP9/AV1...). Stable, so the relative order of the
// non-H264 codecs is preserved. Exported for testing.
function preferH264Order(codecs) {
    const rank = (codec) => {
        const mime = String(codec?.mimeType || '').toLowerCase();
        if (!mime.includes('h264')) return 2;
        return /packetization-mode=1/.test(codec?.sdpFmtpLine || '') ? 0 : 1;
    };
    return [...codecs].sort((a, b) => rank(a) - rank(b));
}

// preferH264 pushes an H264-first codec preference onto a video transceiver.
// Returns true when preferences were applied, false when the environment
// can't do it (older browser), so the caller can warn rather than assume.
function preferH264(transceiver) {
    if (!transceiver || typeof transceiver.setCodecPreferences !== 'function') return false;
    if (typeof RTCRtpSender === 'undefined' || typeof RTCRtpSender.getCapabilities !== 'function') return false;
    const caps = RTCRtpSender.getCapabilities('video');
    if (!caps || !Array.isArray(caps.codecs) || caps.codecs.length === 0) return false;
    try {
        transceiver.setCodecPreferences(preferH264Order(caps.codecs));
        return true;
    } catch {
        return false;
    }
}

// detectPublishVideoCodec picks the publish codec from what this browser can
// actually encode: H264 when available (full feature set), otherwise VP8
// (relay-only fallback - no ABR/P2P/SEI). Defaults to H264 when capability
// introspection is unavailable, since that's what the Origin prefers and a
// genuinely H264-incapable browser will fail loudly rather than silently.
function detectPublishVideoCodec() {
    if (typeof RTCRtpSender === 'undefined' || typeof RTCRtpSender.getCapabilities !== 'function') return 'h264';
    const caps = RTCRtpSender.getCapabilities('video');
    const codecs = caps?.codecs || [];
    const can = (name) => codecs.some((c) => String(c?.mimeType || '').toLowerCase().includes(name));
    if (can('h264')) return 'h264';
    if (can('vp8')) return 'vp8';
    return 'h264';
}

// --- In-band absolute-timestamp SEI injection (H264) ---------------------
//
// The media plane measures end-to-end latency from an absolute UTC-ms value
// embedded in an SEI user_data_unregistered message (ppmmx's
// FindOBSAbsTimestampSEI, pplayer's findObsAbsTimestamp). ppobs injects this
// per frame; a browser publisher must do the same or the stream silently
// loses its real delay telemetry (SLA, AI report, P2P Delay). The wire format
// is fixed and shared, so it is duplicated here rather than imported:
//   SEI NAL (H264 type 6) { payloadType=5, payloadSize=24,
//     user_data_unregistered UUID "OBS-ABSTSS-SEI-v1" (16B),
//     absolute UTC milliseconds big-endian (8B) }
const OBS_ABS_TS_SEI_UUID = new Uint8Array([
    0x4F, 0x42, 0x53, 0x2D, 0x41, 0x42, 0x53, 0x54, // "OBS-ABST"
    0x53, 0x2D, 0x53, 0x45, 0x49, 0x2D, 0x76, 0x31, // "S-SEI-v1"
]);
const ABS_TS_SEI_PAYLOAD_TYPE = 5;
const ABS_TS_SEI_PAYLOAD_SIZE = 24;

// escapeRBSP inserts H.264 emulation-prevention bytes (00 00 -> 00 00 03 when
// the next byte is <= 0x03), the inverse of the parser's unescapeRBSP.
function escapeRBSP(rbsp) {
    const out = [];
    let zeroRun = 0;
    for (let i = 0; i < rbsp.length; i++) {
        const b = rbsp[i];
        if (zeroRun >= 2 && b <= 0x03) {
            out.push(0x03);
            zeroRun = 0;
        }
        out.push(b);
        zeroRun = (b === 0) ? zeroRun + 1 : 0;
    }
    return new Uint8Array(out);
}

// buildAbsTimestampNAL builds the SEI NAL (header + escaped RBSP, no start
// code) for an absolute UTC-millisecond timestamp. Exported for testing.
function buildAbsTimestampNAL(timestampMs) {
    // +1 for rbsp_trailing_bits (a single stop bit, 0x80): without it a
    // timestamp whose last byte is zero leaves the NAL ending in zero bytes,
    // which both parsers strip as padding - truncating the payload. The stop
    // bit also correctly terminates the SEI RBSP.
    const rbsp = new Uint8Array(2 + ABS_TS_SEI_PAYLOAD_SIZE + 1);
    rbsp[0] = ABS_TS_SEI_PAYLOAD_TYPE;
    rbsp[1] = ABS_TS_SEI_PAYLOAD_SIZE;
    rbsp.set(OBS_ABS_TS_SEI_UUID, 2);
    let ts = BigInt(Math.max(0, Math.round(timestampMs)));
    for (let i = 0; i < 8; i++) {
        rbsp[2 + 16 + (7 - i)] = Number(ts & 0xFFn);
        ts >>= 8n;
    }
    rbsp[rbsp.length - 1] = 0x80;
    const escaped = escapeRBSP(rbsp);
    const nal = new Uint8Array(1 + escaped.length);
    nal[0] = 0x06; // H264 SEI, nal_ref_idc=0
    nal.set(escaped, 1);
    return nal;
}

const ANNEX_B_START = new Uint8Array([0x00, 0x00, 0x00, 0x01]);

function looksLikeAnnexB(data) {
    if (data.length < 3 || data[0] !== 0 || data[1] !== 0) return false;
    if (data[2] === 1) return true;
    return data.length >= 4 && data[2] === 0 && data[3] === 1;
}

// injectAbsTimestampSEI prepends an SEI NAL to one Annex-B access unit. It
// returns the input unchanged when the frame isn't Annex-B (nothing safe to
// do), so telemetry never corrupts the stream. Exported for testing.
function injectAbsTimestampSEI(data, timestampMs) {
    if (!looksLikeAnnexB(data)) return data;
    const nal = buildAbsTimestampNAL(timestampMs);
    const out = new Uint8Array(ANNEX_B_START.length + nal.length + data.length);
    out.set(ANNEX_B_START, 0);
    out.set(nal, ANNEX_B_START.length);
    out.set(data, ANNEX_B_START.length + nal.length);
    return out;
}

// attachAbsTimestampInjector wires an Insertable Streams transform onto a
// video RTCRtpSender so every encoded frame carries the SEI. The frame's own
// RTP-domain timestamp (µs) is mapped to the wall clock via an anchor taken on
// the first frame, which keeps per-frame timing accurate instead of stamping
// the injection moment. Returns false when unsupported (non-Chromium), so the
// caller can fall back to the DataChannel relay.
function attachAbsTimestampInjector(sender, { now = () => Date.now() } = {}) {
    if (!sender || typeof sender.createEncodedStreams !== 'function') return false;
    let streams;
    try {
        streams = sender.createEncodedStreams();
    } catch {
        return false;
    }
    let anchorRtpUs = null;
    let anchorWallMs = 0;
    const transform = new TransformStream({
        transform(frame, controller) {
            try {
                if (anchorRtpUs === null) {
                    anchorRtpUs = frame.timestamp;
                    anchorWallMs = now();
                }
                const wallMs = anchorWallMs + (frame.timestamp - anchorRtpUs) / 1000;
                const data = new Uint8Array(frame.data);
                const injected = injectAbsTimestampSEI(data, wallMs);
                if (injected !== data) {
                    controller.enqueue(replaceFrameData(frame, injected.buffer));
                    return;
                }
            } catch {
                // Telemetry must never break publishing; forward as-is.
            }
            controller.enqueue(frame);
        },
    });
    streams.readable.pipeThrough(transform).pipeTo(streams.writable).catch(() => {});
    return true;
}

// replaceFrameData returns a frame carrying new bytes. Chromium's
// RTCRtpScriptTransform/Insertable Streams exposes a constructor clone; older
// implementations accept a direct assignment. Returns the frame unchanged if
// neither works.
function replaceFrameData(frame, data) {
    try {
        if (typeof RTCEncodedVideoFrame !== 'undefined') {
            return new RTCEncodedVideoFrame(frame, { data });
        }
    } catch {
        // Fall through to direct assignment.
    }
    try {
        frame.data = data;
    } catch {
        // Leave the original frame; better a missing SEI than a broken stream.
    }
    return frame;
}

function browserPublishUrl(ppcenter, suffix = '') {
    return new URL('/v1/publish/browser-requests' + suffix, ppcenter).toString();
}

async function readJSONResponse(response, label) {
    let body = null;
    try {
        body = await response.json();
    } catch {
        // Non-JSON body (nginx error page etc.) - fall through to the status.
    }
    if (!response.ok) {
        const code = body?.code || `http_${response.status}`;
        const error = new Error(`${label} failed: ${code}`);
        error.code = code;
        error.status = response.status;
        throw error;
    }
    return body;
}

// requestBrowserPublishSession asks ppcenter for a WHIP credential. `config`
// is { ppcenter, token (console user JWT), appId, streamName, requestRegion? }.
async function requestBrowserPublishSession(config, { fetchImpl = fetch, signal } = {}) {
    const response = await fetchImpl(browserPublishUrl(config.ppcenter), {
        method: 'POST',
        signal,
        headers: {
            'Authorization': `Bearer ${config.token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            appId: config.appId,
            streamName: config.streamName,
            ...(config.requestRegion ? { requestRegion: config.requestRegion } : {}),
            ...(config.codec ? { codec: config.codec } : {}),
            ...(config.enableP2P
                ? { enableP2P: true, natProbeId: config.natProbeId, clientId: config.clientId }
                : {}),
        }),
    });
    return readJSONResponse(response, 'browser publish request');
}

// refreshBrowserPublishSession re-mints the token against the same Origin and
// extends the session. Call it before decision.expiresAt elapses.
async function refreshBrowserPublishSession(config, sessionId, { fetchImpl = fetch, signal } = {}) {
    const response = await fetchImpl(browserPublishUrl(config.ppcenter, `/${encodeURIComponent(sessionId)}/refresh`), {
        method: 'POST',
        signal,
        headers: {
            'Authorization': `Bearer ${config.token}`,
            'Content-Type': 'application/json',
        },
        body: '{}',
    });
    return readJSONResponse(response, 'browser publish refresh');
}

// stopBrowserPublishSession releases the session so it stops counting against
// the per-user concurrency cap. Safe to call on teardown; a 404 (already
// expired/ended) is treated as success.
async function stopBrowserPublishSession(config, sessionId, { fetchImpl = fetch, signal } = {}) {
    const response = await fetchImpl(browserPublishUrl(config.ppcenter, `/${encodeURIComponent(sessionId)}`), {
        method: 'DELETE',
        signal,
        headers: { 'Authorization': `Bearer ${config.token}` },
    });
    if (response.status === 404) return;
    await readJSONResponse(response, 'browser publish stop');
}

function randomClientID() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `webpub-${crypto.randomUUID()}`;
    }
    return `webpub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// probeBrowserPublisherNat is the browser publisher's default NAT-probe
// client: gather a public endpoint via STUN (reusing pplayer's gatherNatProbe)
// and register it as a publisher observation so P2P eligibility can pair the
// page with viewers. Returns { clientId, natProbeId, gathered } to hand to
// BrowserPublisher's natProbe option, or null when nothing usable was found.
// The clientId must be stable from probe to session-create because the probe
// handle is derived from (appId, clientId) server-side.
async function probeBrowserPublisherNat(config, { fetchImpl = fetch, gather, clientId = null, signal } = {}) {
    const id = clientId || config.clientId || randomClientID();
    const gathered = await (gather ? gather(config.ppcenter) : gatherNatProbe({ signal }));
    if (!gathered) return null;
    const response = await fetchImpl(new URL('/v1/publish/browser-probe', config.ppcenter).toString(), {
        method: 'POST',
        signal,
        headers: {
            'Authorization': `Bearer ${config.token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            appId: config.appId,
            streamName: config.streamName,
            clientId: id,
            natType: gathered.natType,
            publicIp: gathered.publicIp,
            publicPort: gathered.publicPort,
        }),
    });
    const body = await readJSONResponse(response, 'browser publish probe');
    return { clientId: id, natProbeId: body.probeId, gathered };
}

// waitForIceGathering resolves once ICE gathering completes, or after
// timeoutMs, so a non-trickle WHIP publish doesn't hang on a candidate source
// that never finishes. WHIP permits sending the offer as soon as gathering is
// done; trickle is an optimization we can add later.
function waitForIceGathering(pc, timeoutMs) {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
        const done = () => {
            pc.removeEventListener?.('icegatheringstatechange', onChange);
            clearTimeout(timer);
            resolve();
        };
        const onChange = () => {
            if (pc.iceGatheringState === 'complete') done();
        };
        const timer = setTimeout(done, timeoutMs);
        pc.addEventListener?.('icegatheringstatechange', onChange);
    });
}

// whipPublish performs the WHIP exchange on an already-populated
// RTCPeerConnection: local offer -> POST to the Origin with the bearer token
// -> apply the answer. Returns the resource Location when the Origin provides
// one (used later for PATCH/ICE trickle).
async function whipPublish(decision, pc, { fetchImpl = fetch, signal, iceGatheringTimeoutMs = 2000 } = {}) {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceGathering(pc, iceGatheringTimeoutMs);

    const response = await fetchImpl(decision.whipUrl, {
        method: 'POST',
        signal,
        headers: {
            'Authorization': `Bearer ${decision.bearerToken}`,
            'Content-Type': 'application/sdp',
        },
        body: pc.localDescription.sdp,
    });
    if (!response.ok) {
        throw new Error(`WHIP publish failed with status ${response.status}`);
    }
    const answerSdp = await response.text();
    await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
    return response.headers?.get?.('Location') || '';
}

const DEFAULT_MEDIA_CONSTRAINTS = {
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
};

// buildMediaConstraints picks getUserMedia constraints. audioOnly drops video
// entirely (mobile/audio use); facingMode selects the camera on devices with
// more than one; an explicit mediaConstraints overrides both.
function buildMediaConstraints({ audioOnly = false, facingMode = 'user', mediaConstraints = null } = {}) {
    if (mediaConstraints) return mediaConstraints;
    const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
    if (facingMode) video.facingMode = facingMode;
    return {
        video: audioOnly ? false : video,
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    };
}

// DEFAULT_SIMULCAST_LAYERS is a three-rung H264 simulcast ladder (full / half /
// quarter resolution). ppmmx accepts up to 5 H264 layers; three covers the
// common weak-network range without multiplying the publisher's encode cost.
const DEFAULT_SIMULCAST_LAYERS = [
    { rid: 'h', scaleResolutionDownBy: 1.0, maxBitrate: 1_500_000 },
    { rid: 'm', scaleResolutionDownBy: 2.0, maxBitrate: 700_000 },
    { rid: 'l', scaleResolutionDownBy: 4.0, maxBitrate: 300_000 },
];

// BrowserPublisher ties it together: create the session, capture, publish,
// keep the token fresh, and tear everything down on stop. All browser
// primitives are injectable so this can be unit-tested under Node and reused
// with non-default constraints.
class BrowserPublisher {
    constructor({
        ppcenter,
        token,
        appId,
        streamName,
        requestRegion = '',
        mediaConstraints = null,
        // audioOnly/formats: mobile adaptation. audioOnly publishes audio only.
        audioOnly = false,
        // facingMode: initial camera on multi-camera devices.
        facingMode = 'user',
        // codec: null (auto-detect) | 'h264' | 'vp8'. VP8 is relay-only.
        codec = null,
        // simulcast: false | true (use DEFAULT_SIMULCAST_LAYERS) | explicit array.
        simulcast = false,
        // seiTimestamps: inject the in-band absolute-timestamp SEI so the
        // media plane can measure real end-to-end delay (H264 only).
        seiTimestamps = false,
        // p2p: also serve viewers directly. Requires natProbe (H264 only), the
        // { clientId, natProbeId } pair obtained from the browser publisher NAT
        // probe (POST /v1/publish/browser-probe).
        p2p = false,
        natProbe = null,
        // autoNatProbe: when p2p is on and no natProbe was supplied, gather and
        // register one via probeNat (browser NAT probe).
        autoNatProbe = true,
        probeNat = probeBrowserPublisherNat,
        fetchImpl = fetch,
        getUserMedia = (constraints) => navigator.mediaDevices.getUserMedia(constraints),
        createPeerConnection = () => new RTCPeerConnection(),
        detectCodec = detectPublishVideoCodec,
        P2PAnswererClass = P2PAnswerer,
        refreshLeadMs = 60 * 1000,
        // Refresh at least this often regardless of token TTL, so the server's
        // per-user idle timeout (which treats a session that stopped
        // refreshing as dead) never reaps a live page.
        maxRefreshMs = 60 * 1000,
        iceGatheringTimeoutMs = 2000,
        onState = () => {},
    }) {
        this.config = { ppcenter, token, appId, streamName, requestRegion, ...(codec ? { codec } : {}) };
        this.codec = codec;
        this.detectCodec = detectCodec;
        this.audioOnly = audioOnly;
        this.facingMode = facingMode;
        this.mediaConstraints = buildMediaConstraints({ audioOnly, facingMode, mediaConstraints });
        this.simulcastLayers = simulcast === true ? DEFAULT_SIMULCAST_LAYERS : (Array.isArray(simulcast) ? simulcast : null);
        this.seiTimestamps = seiTimestamps;
        this.p2p = p2p;
        this.natProbe = natProbe;
        this.autoNatProbe = autoNatProbe;
        this.probeNat = probeNat;
        this.fetchImpl = fetchImpl;
        this.getUserMedia = getUserMedia;
        this.createPeerConnection = createPeerConnection;
        this.P2PAnswererClass = P2PAnswererClass;
        this.refreshLeadMs = refreshLeadMs;
        this.maxRefreshMs = maxRefreshMs;
        this.iceGatheringTimeoutMs = iceGatheringTimeoutMs;
        this.onState = onState;

        this.pc = null;
        this.stream = null;
        this.decision = null;
        this.refreshTimer = null;
        this.answerer = null;
        this.stopped = false;
    }

    async start() {
        this.onState('requesting-session');
        this.codec = (this.codec || this.detectCodec()).toLowerCase();
        this.config = { ...this.config, codec: this.codec };
        // P2P is H264-only and needs a publisher NAT probe result. Without an
        // explicit natProbe, gather+register one now.
        if (this.p2p && this.codec === 'h264' && !this.natProbe?.natProbeId && this.autoNatProbe) {
            this.onState('nat-probe');
            try {
                this.natProbe = await this.probeNat(this.config, { fetchImpl: this.fetchImpl });
            } catch (error) {
                this.onState('nat-probe-failed', error);
            }
        }
        if (this.p2p && this.codec === 'h264' && this.natProbe?.clientId && this.natProbe?.natProbeId) {
            this.config = {
                ...this.config,
                enableP2P: true,
                clientId: this.natProbe.clientId,
                natProbeId: this.natProbe.natProbeId,
            };
        }
        this.decision = await requestBrowserPublishSession(this.config, { fetchImpl: this.fetchImpl });

        // From here a server-side session exists. Every later failure (camera
        // denied, WHIP rejected, ICE timeout...) must release it, otherwise the
        // session keeps counting against the per-user cap until its idle
        // timeout and a few failed starts lock the user out with
        // too_many_publish_sessions. stop() also closes the peer connection and
        // the capture tracks.
        try {
            this.onState('capturing');
            this.stream = await this.getUserMedia(this.mediaConstraints);

            this.onState('publishing');
            this.pc = this.createPeerConnection();
            for (const track of this.stream.getTracks()) {
                this.addPublisherTrack(track);
            }
            await whipPublish(this.decision, this.pc, {
                fetchImpl: this.fetchImpl,
                iceGatheringTimeoutMs: this.iceGatheringTimeoutMs,
            });

            this.startP2P();

            this.scheduleRefresh();
            this.onState('live');
            return this.decision;
        } catch (error) {
            await this.stop();
            throw error;
        }
    }

    // startP2P attaches the answerer when the decision carries a publisher
    // signaling credential (only present when the server issued P2P).
    startP2P() {
        const signal = this.decision?.signal;
        if (!signal?.signalUrl || !signal?.token) return;
        this.answerer = new this.P2PAnswererClass({
            session: {
                signalUrl: signal.signalUrl,
                token: signal.token,
                maxPeers: this.decision.maxP2PSessions ?? 3,
            },
            mediaStream: this.stream,
            onSignal: (message) => this.onState('p2p', message),
            onError: (error) => this.onState('p2p-error', error),
        });
        this.answerer.start();
    }

    // addPublisherTrack adds one sendonly transceiver per captured track,
    // applying simulcast (video only) and H264 preference, and optionally the
    // SEI injector. VP8 is relay-only: no simulcast ladder (the ABR ladder is
    // H264/H265-only), no H264 preference, no SEI.
    addPublisherTrack(track) {
        const video = track.kind === 'video';
        const h264 = this.codec !== 'vp8';
        const options = { direction: 'sendonly', streams: [this.stream] };
        if (video && this.simulcastLayers && h264) options.sendEncodings = this.simulcastLayers;
        const transceiver = this.pc.addTransceiver(track, options);
        if (video) {
            this.videoSender = transceiver?.sender ?? null;
            if (h264) {
                preferH264(transceiver);
                if (this.seiTimestamps) attachAbsTimestampInjector(transceiver?.sender);
            }
        }
        return transceiver;
    }

    // switchCamera swaps the active camera (front/back) on a live publish by
    // replacing the video track on the WHIP sender and every P2P peer sender,
    // so the switch is seamless (no renegotiation on the same resolution).
    async switchCamera() {
        if (!this.stream || this.audioOnly) return false;
        const next = this.facingMode === 'user' ? 'environment' : 'user';
        const replacement = await this.getUserMedia({
            video: { facingMode: next, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
            audio: false,
        });
        const newTrack = replacement.getVideoTracks?.()[0];
        if (!newTrack) return false;

        if (this.videoSender?.replaceTrack) {
            await this.videoSender.replaceTrack(newTrack);
        }
        this.answerer?.replaceVideoTrack?.(newTrack);

        const oldTrack = this.stream.getVideoTracks?.()[0];
        if (oldTrack) {
            this.stream.removeTrack?.(oldTrack);
            oldTrack.stop();
        }
        this.stream.addTrack?.(newTrack);
        this.facingMode = next;
        this.onState('camera-switched', next);
        return true;
    }

    scheduleRefresh() {
        const expiresAt = Date.parse(this.decision?.expiresAt || '');
        const untilExpiry = Number.isNaN(expiresAt) ? this.maxRefreshMs : expiresAt - Date.now() - this.refreshLeadMs;
        const delay = Math.min(this.maxRefreshMs, Math.max(5_000, untilExpiry));
        this.refreshTimer = setTimeout(() => {
            this.refresh().catch((error) => this.onState('refresh-failed', error));
        }, delay);
    }

    async refresh() {
        if (!this.decision) return;
        this.decision = await refreshBrowserPublishSession(this.config, this.decision.sessionId, { fetchImpl: this.fetchImpl });
        this.onState('refreshed');
        this.scheduleRefresh();
    }

    async stop() {
        this.stopped = true;
        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
        this.answerer?.stop();
        this.answerer = null;
        try {
            this.pc?.close?.();
        } catch {
            // Already closed.
        }
        for (const track of this.stream?.getTracks?.() || []) track.stop();
        const sessionId = this.decision?.sessionId;
        this.pc = null;
        this.stream = null;
        this.decision = null;
        if (sessionId) {
            try {
                await stopBrowserPublishSession(this.config, sessionId, { fetchImpl: this.fetchImpl });
            } catch (error) {
                this.onState('stop-failed', error);
            }
        }
        this.onState('stopped');
    }
}

exports["preferH264Order"] = preferH264Order;
exports["preferH264"] = preferH264;
exports["detectPublishVideoCodec"] = detectPublishVideoCodec;
exports["buildAbsTimestampNAL"] = buildAbsTimestampNAL;
exports["injectAbsTimestampSEI"] = injectAbsTimestampSEI;
exports["attachAbsTimestampInjector"] = attachAbsTimestampInjector;
exports["requestBrowserPublishSession"] = requestBrowserPublishSession;
exports["refreshBrowserPublishSession"] = refreshBrowserPublishSession;
exports["stopBrowserPublishSession"] = stopBrowserPublishSession;
exports["probeBrowserPublisherNat"] = probeBrowserPublisherNat;
exports["whipPublish"] = whipPublish;
exports["DEFAULT_MEDIA_CONSTRAINTS"] = DEFAULT_MEDIA_CONSTRAINTS;
exports["buildMediaConstraints"] = buildMediaConstraints;
exports["DEFAULT_SIMULCAST_LAYERS"] = DEFAULT_SIMULCAST_LAYERS;
exports["BrowserPublisher"] = BrowserPublisher;
};

__modules["/p2p-answerer.mjs"] = function (module, exports, __require) {
// Browser P2P publisher (answerer) for PPCDN.
//
// The viewer side of P2P (pplayer's P2PPlaybackPath) sends an SDP `offer` over
// ppcenter's signaling WebSocket; this is the publisher end that must answer
// it. It mirrors ppobs's C++ answerer: one RTCPeerConnection per viewer
// session, capped at the stream's P2P slot count, with the captured media
// tracks added sendonly. Signaling message shapes and the close/fail/connected
// vocabulary match ppcenter/internal/p2p/signal.go and pplayer's player path.
//
// Only H264 is supported (P2P is H264-only server-side); the caller must not
// provision this when publishing VP8.

// UDP-only ICE for the P2P leg too: pplayer never falls back to ICE over TCP.
function iceCandidateTransport(value) {
    const text = String(value || '');
    const rest = text.startsWith('a=candidate:')
        ? text.slice('a=candidate:'.length)
        : text;
    return (rest.split(' ')[2] || '').toLowerCase();
}

function preferUdpSdp(sdp, label) {
    const text = String(sdp || '');
    const lines = text.split('\r\n');
    let udp = 0;
    let tcp = 0;
    for (const line of lines) {
        if (!line.startsWith('a=candidate:')) continue;
        const transport = iceCandidateTransport(line);
        if (transport === 'udp') udp++;
        else if (transport === 'tcp') tcp++;
    }
    if (udp === 0) {
        if (tcp > 0) {
            console.warn(`[${label}] No UDP candidate; falling back to TCP (${tcp} TCP candidate(s))`);
        }
        return { sdp: text, allowTcp: true };
    }
    let dropped = 0;
    const kept = [];
    for (const line of lines) {
        if (line.startsWith('a=candidate:') && iceCandidateTransport(line) !== 'udp') {
            dropped++;
            continue;
        }
        kept.push(line);
    }
    if (dropped > 0) {
        console.warn(`[${label}] UDP preferred: kept ${udp} UDP candidate(s), ` +
            `discarded ${dropped} non-UDP (TCP) candidate(s)`);
    }
    return { sdp: kept.join('\r\n'), allowTcp: false };
}

class P2PAnswerer {
    constructor({
        session,               // { signalUrl, token, maxPeers? }
        mediaStream,           // the local MediaStream to send
        WebSocketClass = globalThis.WebSocket,
        PeerConnectionClass = globalThis.RTCPeerConnection,
        onSignal = () => {},
        onError = () => {},
    }) {
        this.session = session;
        this.mediaStream = mediaStream;
        this.WebSocketClass = WebSocketClass;
        this.PeerConnectionClass = PeerConnectionClass;
        this.onSignal = onSignal;
        this.onError = onError;

        this.ws = null;
        this.peers = new Map(); // sessionId -> { pc, pendingCandidates }
        this.seq = 0;
        this.stopped = false;
    }

    start() {
        this.onSignal({ type: 'ws-connecting', url: this.session.signalUrl });
        this.ws = new this.WebSocketClass(this.session.signalUrl, [
            'ppcdn-p2p-v1', `ppcdn-token.${this.session.token}`,
        ]);
        this.ws.onopen = () => this.onSignal({ type: 'ws-open' });
        this.ws.onmessage = (event) => { this.#onMessage(JSON.parse(event.data)).catch(this.#fail); };
        this.ws.onerror = () => this.#fail(new Error('P2P publisher signaling failed'));
        this.ws.onclose = () => { if (!this.stopped) this.#fail(new Error('P2P publisher signaling closed')); };
    }

    get peerCount() { return this.peers.size; }

    async #onMessage(message) {
        if (this.stopped) return;
        this.onSignal(message);
        switch (message.type) {
            case 'ready':
                break;
            case 'offer':
                await this.#onOffer(message);
                break;
            case 'ice':
                await this.#onIce(message);
                break;
            case 'close':
            case 'fail':
                this.#dropPeer(message.sessionId);
                break;
            case 'error':
                this.onSignal({ type: 'remote-error', reason: message.reason });
                break;
            default:
                break;
        }
    }

    async #onOffer(message) {
        const sessionId = message.sessionId;
        if (!sessionId || this.peers.has(sessionId)) return;
        if (this.peers.size >= (this.session.maxPeers ?? 3)) {
            this.#send({ type: 'fail', sessionId, reason: 'publisher at capacity' });
            return;
        }
        const pc = new this.PeerConnectionClass({ iceServers: [{ urls: PLATFORM_STUN_URL }] });
        const entry = { pc, pendingCandidates: [] };
        this.peers.set(sessionId, entry);
        this.onSignal({ type: 'peer-created', sessionId });

        pc.onicecandidate = (event) => {
            if (!event.candidate) return;
            // Sent unconditionally: the viewer applies the same UDP-preferred
            // policy based on the answer SDP it receives.
            this.#send({ type: 'ice', sessionId, candidate: event.candidate.toJSON() });
        };
        pc.onconnectionstatechange = () => {
            this.onSignal({ type: 'peer-connection', sessionId, value: pc.connectionState });
            if (pc.connectionState === 'connected') {
                this.#send({ type: 'connected', sessionId });
            } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
                this.#send({ type: 'fail', sessionId, reason: 'connection failed' });
                this.#dropPeer(sessionId);
            }
        };

        // Answer the offer's OWN m-lines. The viewer offers one recvonly video
        // and one recvonly audio m-line; we attach our captured tracks to those
        // transceivers and flip them to sendonly. Adding new transceivers
        // instead would leave the offered m-lines unanswered (recvonly) and the
        // viewer would receive no media - the answer arrives but the player
        // gets no track and falls back to edge.
        const offer = preferUdpSdp(message.sdp, 'P2P ICE offer');
        entry.allowTcpRemote = offer.allowTcp;
        await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
        for (const candidate of entry.pendingCandidates) {
            if (entry.allowTcpRemote ||
                iceCandidateTransport(candidate.candidate) === 'udp') {
                await pc.addIceCandidate(candidate);
            }
        }
        entry.pendingCandidates = [];

        const tracks = this.mediaStream.getTracks();
        for (const transceiver of pc.getTransceivers?.() ?? []) {
            const kind = transceiver.receiver?.track?.kind;
            const track = tracks.find((t) => t.kind === kind);
            if (track) {
                transceiver.direction = 'sendonly';
                await transceiver.sender?.replaceTrack?.(track);
            } else {
                transceiver.direction = 'inactive';
            }
        }

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        // Send every local candidate; the viewer decides UDP vs TCP from the
        // answer SDP (TCP only when no UDP candidate is present).
        this.#send({ type: 'answer', sessionId, sdp: answer.sdp });
    }

    async #onIce(message) {
        const entry = this.peers.get(message.sessionId);
        if (!entry || !message.candidate) return;
        if (entry.pc.remoteDescription &&
            !entry.allowTcpRemote &&
            iceCandidateTransport(message.candidate.candidate) !== 'udp') {
            console.log('[P2P ICE] UDP preferred: ignoring non-UDP remote candidate');
            return;
        }
        if (entry.pc.remoteDescription) {
            await entry.pc.addIceCandidate(message.candidate);
        } else {
            entry.pendingCandidates.push(message.candidate);
        }
    }

    #dropPeer(sessionId) {
        const entry = this.peers.get(sessionId);
        if (!entry) return;
        this.peers.delete(sessionId);
        try { entry.pc.close(); } catch { /* already closed */ }
        this.onSignal({ type: 'peer-closed', sessionId });
    }

    // replaceVideoTrack swaps the outgoing video track on every peer (e.g. a
    // front/back camera switch) without renegotiating, mirroring the WHIP
    // sender replacement BrowserPublisher.switchCamera does.
    replaceVideoTrack(track) {
        for (const { pc } of this.peers.values()) {
            const sender = pc.getSenders?.().find((s) => s.track?.kind === 'video');
            try { sender?.replaceTrack?.(track); } catch { /* ignore */ }
        }
    }

    #send(message) {
        if (!this.ws || this.ws.readyState !== this.WebSocketClass.OPEN) return;
        this.seq += 1;
        this.ws.send(JSON.stringify({ v: 1, seq: this.seq, sentAt: Date.now(), ...message }));
    }

    #fail(error) {
        if (!this.stopped) this.onError(error);
    }

    stop(reason = 'stopped') {
        if (this.stopped) return;
        this.stopped = true;
        for (const sessionId of [...this.peers.keys()]) {
            this.#send({ type: 'close', sessionId, reason });
            this.#dropPeer(sessionId);
        }
        this.ws?.close();
    }
}

exports["P2PAnswerer"] = P2PAnswerer;
};

const __sdk = __require("/pplayer.js");
const __publisher = __require("/ppwebpublish.mjs");
const PPPlayer = __sdk.PPPlayer;
const { preferH264Order, preferH264, detectPublishVideoCodec, buildAbsTimestampNAL, injectAbsTimestampSEI, attachAbsTimestampInjector, requestBrowserPublishSession, refreshBrowserPublishSession, stopBrowserPublishSession, probeBrowserPublisherNat, whipPublish, DEFAULT_MEDIA_CONSTRAINTS, buildMediaConstraints, DEFAULT_SIMULCAST_LAYERS, BrowserPublisher } = __publisher;
if (typeof window !== 'undefined') window.PPPlayer = PPPlayer;
export { PPPlayer, preferH264Order, preferH264, detectPublishVideoCodec, buildAbsTimestampNAL, injectAbsTimestampSEI, attachAbsTimestampInjector, requestBrowserPublishSession, refreshBrowserPublishSession, stopBrowserPublishSession, probeBrowserPublisherNat, whipPublish, DEFAULT_MEDIA_CONSTRAINTS, buildMediaConstraints, DEFAULT_SIMULCAST_LAYERS, BrowserPublisher };
export default PPPlayer;

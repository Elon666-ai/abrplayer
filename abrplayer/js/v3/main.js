/**
 * main.js
 * UI bindings for site-based ABR playback.
 */

window.VConsole && new window.VConsole();

let pageSiteName = currentSiteName;
let pageViewName = 'fwh';
let pageStreamNames = null;
let pageEmbeddedMode = false;
let pagePreviewMode = '';
let pageMode = 'auto'; // 'auto' | 'manual'
let pageCdnLine = 'tencent'; // 'tencent' | 'ppcdn'
let pageCdnChoice = 'auto'; // 'auto' | 'tencent' | 'ppcdn'
let pageProtocol = 'webrtc';
let ppcdnStatsVisible = false;
// ppcdn audio-only: the ladder publishes a real Opus track (TRACKS_INFO) and
// selecting it pauses video server-side - the ppcdn equivalent of tencent's
// `bottom`. The SDK rewrites #quality-select with numeric track ids after every
// TRACKS_INFO, so the page has to remember which id that is (to label the
// option "Audio only") and which mode is active (to cover switches correctly).
let ppcdnAudioTrackId = null;
let ppcdnAudioOnly = false;
// A video layer the viewer pinned by hand (the option label, e.g. "1080p").
// A session rebuild - the foreground recovery below, or a CDN line switch -
// starts a fresh SDK session, which would otherwise return to the SDK's own
// starting layer. Remembered per stream so it is re-applied on the new
// session; audio-only is deliberately not restored (coming back to the
// foreground reopens on video).
let ppcdnPinnedLayer = null;
let playRequestSeq = 0;
let previewGridPlayers = [];
const PREVIEW_GRID_CONNECTING_NOTICE_MS = 12000;
const PREVIEW_GRID_HARD_TIMEOUT_MS = 45000;

const SITE_OPTIONS = [
  { value: 'studio_demo1' },
  { value: 'studio_demo2' }
];

const VIEW_OPTIONS = [
  { value: 'fwh' },
  { value: 'fwv' }
];

const DEFAULT_VIEW_BY_SITE = {
  studio_demo1: 'fwh',
  studio_demo2: 'fwv'
};

const SITE_BY_STREAM = {
  'demo1-fwh': 'studio_demo1',
  'demo1-fwv': 'studio_demo1',
  'demo2-fwv': 'studio_demo2',
  'demo2-fwh': 'studio_demo2',
};

const QUALITY_LEVEL_ORDER = ['original', 'high', 'standard', 'economic'];
const QUALITY_LABELS = {
  auto: 'auto',
  original: 'Original',
  high: 'High',
  standard: 'Standard',
  economic: 'Economic',
  bottom: 'audio'
};
let availableQualityLevels = QUALITY_LEVEL_ORDER.slice();

// Manual-play mode has no site/view stream ladder to resolve quality against
// (the path is a free-form "app/streamName" the operator typed), so quality
// selection is applied as a suffix on the typed stream name instead. 'auto'
// means "play the path exactly as typed", matching pre-existing behavior.
const MANUAL_QUALITY_SUFFIX = {
  original: '',
  high: '_high',
  standard: '_standard',
  economic: '_economic',
  bottom: '_standard'
};

function normalizeCdnLine(value) {
  return value === 'ppcdn' ? 'ppcdn' : 'tencent';
}

function normalizeCdnChoice(value) {
  return !value || value === 'auto' ? 'auto' : normalizeCdnLine(value);
}

function normalizePlaybackProtocol(value) {
  return value === 'http-flv' || value === 'hls' ? value : 'webrtc';
}

function syncProtocolSelects() {
  for (const id of ['protocol-select', 'manual-protocol-select']) {
    const select = document.getElementById(id);
    if (!select) continue;
    select.value = pageProtocol;
    if (typeof M !== 'undefined') {
      M.FormSelect.getInstance(select)?.destroy();
      M.FormSelect.init(select);
    }
  }
  const address = document.getElementById('webrtc');
  const example = pageProtocol === 'hls' ? 'https://…/stream.m3u8' : 'https://…/stream.flv';
  if (address) address.placeholder = pageProtocol === 'webrtc' ? 'webrtc://' : example;
  const path = document.getElementById('manual-path');
  if (path) path.placeholder = pageProtocol === 'webrtc' ? 'live/demo1-fwh-tst' : `live/stream or ${example}`;
}

function setPlaybackProtocol(value) {
  const protocol = normalizePlaybackProtocol(value);
  if (protocol === pageProtocol) return;
  cancelPlayAttempt();
  pageProtocol = protocol;
  lastPlayStats = null;
  syncProtocolSelects();
  restartCdnLine(pageCdnLine, false);
}

function preferredCdnLine() {
  return normalizeCdnLine(getCookie('phil_preferred_cdn'));
}

function selectCdnLine(line) {
  pageCdnLine = line;
  console.log(`[CDN] Selected ${line} (mode=${pageCdnChoice})`);
}

function normalizeSiteName(siteName) {
  const value = (siteName || '').trim();
  if (SITE_OPTIONS.some(site => site.value === value)) return value;
  if (value === 'demo1') return 'studio_demo1';
  if (value === 'demo2' || value === 'studio_demo2legacy' || value === 'demo2legacy') return 'studio_demo2';
  if (SITE_BY_STREAM[value]) return SITE_BY_STREAM[value];
  // Handle stream variant names like "demo2-fwv_standard", "demo2-fwv_standard_hevc"
  for (const [stream, site] of Object.entries(SITE_BY_STREAM)) {
    if (value.startsWith(stream + '_')) return site;
  }
  return SITE_OPTIONS[0].value;
}

function normalizeViewName(viewName) {
  const value = (viewName || '').trim().toLowerCase();
  if (VIEW_OPTIONS.some(view => view.value === value)) return value;
  return VIEW_OPTIONS[0].value;
}

function defaultViewForSite(siteName) {
  return DEFAULT_VIEW_BY_SITE[normalizeSiteName(siteName)] || VIEW_OPTIONS[0].value;
}

function viewNameFromStream(streamName) {
  const value = (streamName || '').trim().toLowerCase();
  if (value.includes('fwv')) return 'fwv';
  if (value.includes('fwh')) return 'fwh';
  return '';
}

function streamBaseNameForSiteView(siteName, viewName) {
  const siteBase = normalizeSiteName(siteName).replace(/^studio_/, '');
  return `${siteBase}-${normalizeViewName(viewName)}`;
}

function legacyStreamName(streamName) {
  const value = (streamName || '').trim();
  const match = value.match(/^(demo1|demo2)_(fwh|fwv)(.*)$/);
  if (!match) return value;
  return `${match[1]}-${match[2]}${match[3]}`;
}

function streamNameForLevel(base, level) {
  switch (level) {
    case 'original': return base;
    case 'high': return `${base}_high`;
    case 'standard': return `${base}_standard`;
    case 'economic': return `${base}_economic`;
    default: return '';
  }
}

function streamNamesFromSelection(siteName, viewName, levels) {
  const base = streamBaseNameForSiteView(siteName, viewName);
  const names = {};
  const activeLevels = Array.isArray(levels) && levels.length ? levels : QUALITY_LEVEL_ORDER;
  for (const level of activeLevels) {
    const name = streamNameForLevel(base, level);
    if (name) names[level] = name;
  }
  // Audio-only keeps a distinct logical name (so ABR treats it as bottom) while
  // its playback source resolves to the 720P stream.
  names.bottom = `${base}_audio`;
  return names;
}

function streamNamesFromParams(params, fallback) {
  const streamNames = Object.assign({}, fallback || {});
  const mappings = [
    ['bottom', 'bottom'],
    ['economic', 'economic'],
    ['standard', 'standard'],
    ['high', 'high'],
    ['original', 'original']
  ];
  let hasOverride = false;
  for (const [paramName, key] of mappings) {
    const value = (params.get(paramName) || '').trim();
    if (!value) continue;
    streamNames[key] = value;
    hasOverride = true;
  }
  return hasOverride ? streamNames : fallback;
}

function streamNamesForPlayback(streamNames) {
  if (!window.__useLegacyStreamNames) return streamNames;
  return Object.keys(streamNames || {}).reduce((out, key) => {
    out[key] = legacyStreamName(streamNames[key]);
    return out;
  }, {});
}

function normalizeQualityChoice(choice) {
  const value = (choice || '').trim().toLowerCase();
  if (value === 'audio' || value === 'audio-only' || value === 'audio_only' || value === 'bottom') return 'bottom';
  if (value === '1080p' || value === '1080') return 'original';
  if (value === '720p' || value === '720' || value === 'hevc' || value === 'standard_hevc') return 'standard';
  if (value === '360p' || value === '360') return 'economic';
  if (value === 'auto' || QUALITY_LEVEL_ORDER.includes(value)) return value;
  return 'auto';
}

function isTruthyParam(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on';
}

function applyEmbeddedMode(params) {
  pageEmbeddedMode = isTruthyParam(params.get('embedded'));
  pagePreviewMode = (params.get('preview') || '').trim().toLowerCase();
  if (!pageEmbeddedMode) return;
  document.documentElement.classList.add('embedded-player');
  document.body.classList.add('embedded-player');
  if (pagePreviewMode === 'grid') {
    document.documentElement.classList.add('preview-grid-mode');
    document.body.classList.add('preview-grid-mode');
  }
  applyEmbeddedControlVisibility(params);
  if (isTruthyParam(params.get('muted')) && typeof setPlayerMuted === 'function') {
    setPlayerMuted(true);
  }
}

/* ------------------------
   Embedded control-button visibility (iframe only)
   ------------------------
   `controls`     whitelist: all (default) | none | comma list of buttons to keep
   `hideControls` blacklist: comma list of buttons to hide

   Tokens: play/pause, volume/mute, progress/seek, time/timer, fullscreen,
   rate/speed, live, captions/subtitle, audio, chapters, descriptions,
   pip, quality. `none` hides the whole control bar.
   Hidden tokens are stored as `data-abrp-hide` on <body>; main.css maps them
   to the video-js control classes, so they also apply to players created later. */
const EMBED_CONTROL_TOKENS = [
  'play', 'volume', 'progress', 'time', 'fullscreen',
  'rate', 'live', 'captions', 'audio', 'chapters', 'descriptions', 'pip', 'quality'
];

const EMBED_CONTROL_ALIASES = {
  play: 'play', pause: 'play', playback: 'play', playtoggle: 'play', playcontrol: 'play',
  volume: 'volume', mute: 'volume', volumepanel: 'volume',
  progress: 'progress', seek: 'progress', progressbar: 'progress',
  time: 'time', timer: 'time', times: 'time',
  fullscreen: 'fullscreen', fullscreencontrol: 'fullscreen',
  rate: 'rate', speed: 'rate', playbackrate: 'rate',
  live: 'live',
  captions: 'captions', caption: 'captions', subtitle: 'captions', subtitles: 'captions', subs: 'captions',
  audio: 'audio', audiotrack: 'audio',
  chapters: 'chapters',
  descriptions: 'descriptions', description: 'descriptions', desc: 'descriptions',
  pip: 'pip', pictureinpicture: 'pip',
  quality: 'quality'
};

function parseEmbeddedControlList(raw) {
  return String(raw || '')
    .toLowerCase()
    .split(/[,\s]+/)
    .map(function (item) { return item.trim(); })
    .filter(Boolean);
}

function setEmbeddedHiddenControls(tokens) {
  if (!document.body) return;
  const value = Array.from(tokens).join(' ');
  if (value) document.body.setAttribute('data-abrp-hide', value);
  else document.body.removeAttribute('data-abrp-hide');
}

function applyEmbeddedControlVisibility(params) {
  if (!pageEmbeddedMode) return;

  const showRaw = parseEmbeddedControlList(params.get('controls'));
  const hideRaw = parseEmbeddedControlList(params.get('hideControls') || params.get('hidecontrols') || params.get('hide'));
  const hidden = new Set();
  // Embedded playback starts with a clean picture. Explicit control options
  // can still reveal selected buttons when an integration needs them.
  let hideBar = !showRaw.length && !hideRaw.length;

  const isOff = function (token) {
    return token === 'none' || token === '0' || token === 'off' || token === 'false';
  };
  const isOn = function (token) {
    return token === 'all' || token === '1' || token === 'on' || token === 'true';
  };

  if (showRaw.length) {
    if (showRaw.some(isOff)) {
      hideBar = true;
    } else if (!showRaw.some(isOn)) {
      // A plain list is a whitelist: everything not listed is hidden.
      const keep = new Set();
      showRaw.forEach(function (token) {
        const control = EMBED_CONTROL_ALIASES[token];
        if (control) keep.add(control);
        else console.warn(`[Embed] unknown control token: ${token}`);
      });
      EMBED_CONTROL_TOKENS.forEach(function (control) {
        if (!keep.has(control)) hidden.add(control);
      });
    }
  }

  hideRaw.forEach(function (token) {
    if (isOff(token) || isOn(token)) { hideBar = true; return; }
    const control = EMBED_CONTROL_ALIASES[token];
    if (control) hidden.add(control);
    else console.warn(`[Embed] unknown hide control token: ${token}`);
  });

  if (hideBar) {
    hidden.clear();
    hidden.add('bar');
  }
  setEmbeddedHiddenControls(hidden);
  if (hidden.size) {
    console.log(`[Embed] hidden controls: ${Array.from(hidden).join(',')}`);
  }
}

/* ------------------------
   Embedded postMessage control
   ------------------------
   The parent page can change the playback selection without reloading the
   iframe by posting a command to this window. Supported shapes:

     { type: 'abrplayer:set', site: 'studio_demo1', view: 'fwh', quality: 'standard', gameRound: '20251204001' }
     { type: 'abrplayer:site', value: 'studio_demo2' }
     { type: 'site', site: 'studio_demo2' }
     { action: 'setQuality', quality: 'high' }
     { type: 'abrplayer:getState' }
     { type: 'abrplayer:play' }

   The player replies with 'abrplayer:ready' once and 'abrplayer:state' after
   every applied change. */

let embedControlReady = false;
let embedCommandQueue = Promise.resolve();
let embedCommandSeq = 0;
const pendingEmbedCommands = [];

function currentEmbedState() {
  return {
    site: pageSiteName,
    view: pageViewName,
    quality: selectedQualityLevel(),
    cdn: pageCdnLine,
    protocol: pageProtocol,
    mode: pageMode,
    embedded: pageEmbeddedMode,
    muted: typeof playerMuted !== 'undefined' ? !!playerMuted : false,
    playing: lastPlayStatus === 'playing',
    playStatus: lastPlayStatus
  };
}

function postEmbedEvent(type, extra) {
  if (!window.parent || window.parent === window) return;
  try {
    // Envelope fields are assigned last so payload fields (for example a
    // stream's own `source`) can never overwrite them; parents filter on
    // `source === 'abrplayer'` and `type`.
    window.parent.postMessage(
      Object.assign({}, currentEmbedState(), extra || {}, { source: 'abrplayer', type: type, event: type }),
      '*'
    );
  } catch (e) {}
}

// Same-page callbacks (non-iframe usage):
//   window.AbrPlayerEvents = { onSuccess: fn, onError: fn, onAutoplayBlocked: fn, onMute: fn }
window.AbrPlayerEvents = window.AbrPlayerEvents || { onSuccess: null, onError: null, onAutoplayBlocked: null, onMute: null };

function invokeLocalListener(name, payload) {
  const api = window.AbrPlayerEvents;
  const handler = api && api[name];
  if (typeof handler !== 'function') return;
  try { handler(payload); } catch (err) {
    console.error(`[Embed] ${name} handler failed:`, err && err.message ? err.message : err);
  }
}

function emitEmbedEvent(type, extra) {
  const payload = Object.assign({}, currentEmbedState(), extra || {}, { source: 'abrplayer', type: type, event: type });
  postEmbedEvent(type, extra);
  invokeLocalListener(type, payload);
}

/* ------------------------
   Playback result notifications
   ------------------------
   Every playback attempt gets a request id. When the stream actually starts
   the player emits 'onSuccess'; when it cannot start (missing URL, player
   init/play failure, fatal error, or no first frame before the timeout) it
   emits 'onError'. If the browser requires a tap, it emits
   'onAutoplayBlocked' and also reports 'onSuccess' so the parent can enter
   while the live preview is loading. That success has autoplayBlocked: true
   and playbackStarted: false; a later tap does not send a second success for
   the same request. Mute changes emit 'onMute'. */

const PLAY_RESULT_TIMEOUT_MS = 20000;
const PPCDN_RESULT_TIMEOUT_MS = 30000;
const PREVIEW_GRID_RESULT_TIMEOUT_MS = 30000;
const CDN_STARTUP_TIMEOUT_MS = 30000;
const CDN_RETRY_DELAY_MS = 90000;
const CDN_PREFERENCE_DAYS = 8 / 24;

let playResultSeq = 0;
let playResultSettled = true;
let playResultTimer = null;
let activePlayRequestId = '';
let activePlayTrigger = '';
let lastPlayStatus = '';
let lastEmbedCommandId = '';
let queuedPlayTrigger = 'ui';
let queuedPlayRequestId = '';
let ppcdnStartPollTimer = null;
let cdnStartup = null;

function cancelCdnStartup() {
  if (cdnStartup) clearTimeout(cdnStartup.timer);
  cdnStartup = null;
}

function tryOtherCdn(info) {
  const startup = cdnStartup;
  if (!startup) return false;
  clearTimeout(startup.timer);
  const next = pageCdnLine === 'tencent' ? 'ppcdn' : 'tencent';
  console.warn(`[CDN] ${pageCdnLine} startup failed: ${info?.reason || 'unknown'}`);
  if (!startup.tried.has(next)) {
    const requestId = activePlayRequestId;
    const trigger = activePlayTrigger;
    Promise.resolve().then(() => {
      if (cdnStartup !== startup) return;
      setNextPlayTrigger(trigger, requestId);
      restartCdnLine(next, true);
    });
    return true;
  }
  console.warn('[CDN] Both lines failed; retrying from tencent in 90 s.');
  startup.timer = setTimeout(() => {
    if (cdnStartup !== startup) return;
    setNextPlayTrigger('cdn-retry');
    restartCdnLine('tencent', false);
  }, CDN_RETRY_DELAY_MS);
  return false;
}

function setNextPlayTrigger(trigger, requestId) {
  queuedPlayTrigger = trigger || 'ui';
  queuedPlayRequestId = requestId || '';
}

function clearPlayResultTimer() {
  if (playResultTimer) {
    clearTimeout(playResultTimer);
    playResultTimer = null;
  }
}

function clearPpcdnStartPoll() {
  if (ppcdnStartPollTimer) {
    clearInterval(ppcdnStartPollTimer);
    ppcdnStartPollTimer = null;
  }
}

function beginPlayAttempt(trigger) {
  tencentStallCount = 0;
  resetTencentFpsStats();
  lastPlayStats = null;
  playResultSeq += 1;
  clearPlayResultTimer();
  clearPpcdnStartPoll();
  activePlayTrigger = trigger || queuedPlayTrigger || 'ui';
  activePlayRequestId = queuedPlayRequestId || (`play-${playResultSeq}`);
  queuedPlayTrigger = 'ui';
  queuedPlayRequestId = '';
  playResultSettled = false;
  lastPlayStatus = '';
  return activePlayRequestId;
}

// Explicit stop / teardown: suppress the pending result without reporting an
// error (the caller asked for the stop).
function cancelPlayAttempt() {
  cancelCdnStartup();
  clearPlayResultTimer();
  clearPpcdnStartPoll();
  playResultSettled = true;
  activePlayRequestId = '';
  activePlayTrigger = '';
  lastPlayStatus = '';
}

function playResultPayload(extra) {
  return Object.assign({
    requestId: activePlayRequestId,
    trigger: activePlayTrigger
  }, currentEmbedState(), extra || {});
}

function notifyPlaySuccess(info) {
  if (info && (info.audioOnly || /^[1-9]\d*x[1-9]\d*$/.test(info.resolution))) livePreview.stop();
  const autoplayBlocked = !!info?.autoplayBlocked;
  if (activePlayRequestId) {
    cancelCdnStartup();
    if (!autoplayBlocked && lastPlayStatus !== 'playing' && pagePreviewMode !== 'grid') {
      setCookie('phil_preferred_cdn', pageCdnLine, CDN_PREFERENCE_DAYS);
    }
  }
  // A start that already timed out can still paint later (weak link, slow
  // handshake, ABR retry). The parent has seen onError and is showing its
  // failure state, so the late success must still be delivered: without it the
  // embed stays broken while the player is actually running underneath.
  const recovered = playResultSettled && lastPlayStatus === 'failed';
  if (playResultSettled && !recovered) {
    if (lastPlayStatus === 'autoplay-blocked' && !autoplayBlocked) lastPlayStatus = 'playing';
    return;
  }
  playResultSettled = true;
  clearPlayResultTimer();
  clearPpcdnStartPoll();
  lastPlayStatus = autoplayBlocked ? 'autoplay-blocked' : 'playing';
  // Reveal either the playing video or the live preview behind a blocked player.
  if (typeof unfreezeLastFrame === 'function') unfreezeLastFrame();
  const payload = playResultPayload(Object.assign({ phase: 'playback' }, info || {}));
  if (recovered) payload.recovered = true;
  console.log(`[Embed] onSuccess request=${payload.requestId} trigger=${payload.trigger}${recovered ? ' (recovered after a reported failure)' : ''}`);
  emitEmbedEvent('onSuccess', payload);
}

function notifyPlayFailure(info) {
  if (playResultSettled) return;
  playResultSettled = true;
  clearPlayResultTimer();
  clearPpcdnStartPoll();
  lastPlayStatus = 'failed';
  if (tryOtherCdn(info)) return;
  // Do not keep the old frame up as if it were live when the switch failed.
  if (typeof unfreezeLastFrame === 'function') unfreezeLastFrame();
  const payload = playResultPayload(Object.assign({ phase: 'playback' }, info || {}));
  console.warn(`[Embed] onError request=${payload.requestId} trigger=${payload.trigger}`, payload.reason || '', payload.message || '');
  emitEmbedEvent('onError', payload);
}

function notifyAutoplayBlocked(info) {
  updateLivePreview({ immediate: true });
  // A block can surface after the result timer already reported onError: the
  // iOS SDK reports -2003 (and its `blocked` event) only once media is
  // flowing, and a slow first attach can exceed the 20 s timeout. The parent
  // is showing its failure mask by then, so the blocked success must still be
  // delivered; notifyPlaySuccess() marks it recovered for exactly that case.
  const lateAfterFailure = playResultSettled && lastPlayStatus === 'failed';
  if (playResultSettled && !lateAfterFailure) return;
  // Safari requires a gesture for video. Let the parent enter the game while
  // the live preview loads, without claiming that media playback has started.
  const requestId = activePlayRequestId;
  const payload = playResultPayload(Object.assign({ phase: 'playback', reason: 'autoplay-blocked' }, info || {}));
  console.warn(`[Embed] onAutoplayBlocked request=${payload.requestId} trigger=${payload.trigger}`);
  emitEmbedEvent('onAutoplayBlocked', payload);
  if ((playResultSettled && !lateAfterFailure) || activePlayRequestId !== requestId) return;
  notifyPlaySuccess(Object.assign({}, info || {}, {
    phase: 'autoplay-blocked',
    reason: 'autoplay-blocked',
    autoplayBlocked: true,
    playbackStarted: false
  }));
}

function notifyMuteChange(muted) {
  // The control channel reports the initial mute state once it is live (see
  // markEmbedControlReady), so only changes are emitted afterwards.
  if (!embedControlReady) return;
  const payload = Object.assign({ phase: 'mute' }, currentEmbedState(), { muted: !!muted });
  console.log(`[Embed] onMute muted=${payload.muted}`);
  emitEmbedEvent('onMute', payload);
}

function armPlayResultTimer(timeoutMs) {
  clearPlayResultTimer();
  const attemptSeq = playResultSeq;
  const limit = timeoutMs || PLAY_RESULT_TIMEOUT_MS;
  playResultTimer = setTimeout(function () {
    playResultTimer = null;
    if (playResultSettled || playResultSeq !== attemptSeq) return;
    notifyPlayFailure({
      reason: 'timeout',
      message: `playback did not start within ${limit} ms`
    });
  }, limit);
}

function normalizeEmbedMessage(data) {
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch (e) { return null; }
  }
  if (!data || typeof data !== 'object') return null;

  const rawType = String(data.type || data.action || data.event || '').trim().toLowerCase();
  const fieldType = rawType.replace(/^abrplayer[:.]/, '');
  const knownTypes = [
    'set', 'update', 'config', 'play', 'getstate',
    'site', 'view', 'quality', 'cdn', 'muted',
    'setsite', 'setview', 'setquality', 'setcdn', 'setmuted',
    'selectsite', 'selectview'
  ];
  const hasState = ['site', 'siteName', 'view', 'viewName', 'quality', 'cdn', 'muted'].some(
    key => data[key] !== undefined && data[key] !== null
  );
  if (!knownTypes.includes(fieldType) && !hasState) return null;

  const pick = function () {
    for (let i = 0; i < arguments.length; i++) {
      const key = arguments[i];
      if (data[key] !== undefined && data[key] !== null) return data[key];
    }
    return undefined;
  };
  const fieldValue = function (field) {
    if (fieldType === field) return pick('value', 'data', field);
    return pick(field, field + 'Name');
  };

  const command = {};
  const site = fieldValue('site');
  const view = fieldValue('view');
  const quality = fieldValue('quality');
  const cdn = fieldValue('cdn');
  const muted = fieldType === 'muted' ? pick('value', 'muted') : pick('muted');
  if (site !== undefined) command.site = site;
  if (view !== undefined) command.view = view;
  if (quality !== undefined) command.quality = quality;
  if (cdn !== undefined) command.cdn = cdn;
  if (muted !== undefined) command.muted = muted;
  if (fieldType === 'set' && typeof data.gameRound === 'string') {
    command.gameRound = data.gameRound.trim();
  }
  if (fieldType === 'play' || data.play === true) command.play = true;
  if (fieldType === 'getstate' || data.getState === true) command.getState = true;

  if (!Object.keys(command).length) return null;
  return command;
}

function setQualitySelectValue(quality) {
  const select = document.getElementById('quality-select');
  if (!select) return;
  select.value = quality;
  if (typeof M !== 'undefined') {
    const inst = M.FormSelect.getInstance(select);
    if (inst) inst.destroy();
    M.FormSelect.init(select);
  }
}

async function applyEmbedCommand(command) {
  if (!command) return;
  if (pageMode === 'apidoc') return;

  const commandId = `cmd-${++embedCommandSeq}`;
  lastEmbedCommandId = commandId;

  if (pageEmbeddedMode && command.gameRound !== undefined) setPlaybackStatRound(command.gameRound);

  if (command.muted !== undefined) {
    const muted = isTruthyParam(command.muted);
    if (typeof setPlayerMuted === 'function') setPlayerMuted(muted, { persist: true });
  }

  const siteChanged = command.site !== undefined && normalizeSiteName(command.site) !== pageSiteName;
  const targetSite = siteChanged ? normalizeSiteName(command.site) : pageSiteName;
  const targetView = command.view !== undefined
    ? normalizeViewName(command.view)
    : (siteChanged ? defaultViewForSite(targetSite) : pageViewName);
  const viewChanged = targetView !== pageViewName;
  const currentQuality = selectedQualityLevel();
  const targetQuality = command.quality !== undefined ? normalizeQualityChoice(command.quality) : currentQuality;
  const qualityChanged = command.quality !== undefined && targetQuality !== currentQuality;
  const targetChoice = command.cdn === undefined ? pageCdnChoice : normalizeCdnChoice(command.cdn);
  const choiceChanged = targetChoice !== pageCdnChoice;
  const targetCdn = choiceChanged ? (targetChoice === 'auto' ? preferredCdnLine() : targetChoice) : pageCdnLine;
  const cdnChanged = targetCdn !== pageCdnLine;
  const needsRestart = siteChanged || viewChanged || qualityChanged || choiceChanged || command.play;

  if (!needsRestart) {
    if (command.getState) postEmbedEvent('abrplayer:state', { requestId: commandId });
    return;
  }

  console.log(`[Embed] apply site=${targetSite}, view=${targetView}, quality=${targetQuality}, cdn=${targetCdn}`);

  // Auto mode is the only mode that understands site/view/quality. Switch
  // back when the parent drives the player from manual or docs mode.
  if (pageMode !== 'auto') setPageMode('auto');

  // Persist first: the selects are repopulated from cookies.
  if (siteChanged) setCookie('phil_site_choice', targetSite, 1);
  if (siteChanged || viewChanged) {
    setCookie('phil_view_choice', targetView, 1);
    clearSavedStreamChoice();
  }
  if (command.quality !== undefined) setCookie('phil_quality_choice', targetQuality, 1);
  cancelPlayAttempt();
  if (choiceChanged) {
    pageCdnChoice = targetChoice;
    selectCdnLine(targetCdn);
    syncCdnSelectValue();
  }

  if (siteChanged || viewChanged) {
    livePreview.stop();
    await populateStreamSelect(targetSite, targetView);
  } else if (cdnChanged) {
    populateQualitySelect();
    populateManualQualitySelect();
  } else if (qualityChanged) {
    setQualitySelectValue(targetQuality);
  }

  playRequestSeq++;
  setNextPlayTrigger('command', commandId);
  if (pageEmbeddedMode && pagePreviewMode === 'grid') {
    await startPreviewGrid();
    postEmbedEvent('abrplayer:state', { requestId: commandId });
    return;
  }

  // Cover the player with the last frame before the old <video> is torn
  // down; it is revealed when the new stream paints (or on failure/timeout).
  if (typeof freezeLastFrame === 'function') freezeLastFrame();
  destroyPlayer();
  if (typeof clearCanvas === 'function') clearCanvas();
  autoSelectActive = false;
  if (monitorTimer) { clearInterval(monitorTimer); monitorTimer = null; }
  startPlayTime = 0;
  currentWebrtcUrl = null;
  const webrtcInput = document.getElementById('webrtc');
  if (webrtcInput) webrtcInput.value = '';
  $('.stat-info').hide();
  $('ul.stat').empty();
  updateAutoWebrtcUrlPreview();
  await startSelectedQuality();
  postEmbedEvent('abrplayer:state', { requestId: commandId });
}

function enqueueEmbedCommand(command) {
  if (!command) return embedCommandQueue;
  embedCommandQueue = embedCommandQueue
    .then(function () { return applyEmbedCommand(command); })
    .catch(function (err) {
      const message = String(err && err.message || err || 'command failed');
      console.error('[Embed] apply command failed:', message);
      emitEmbedEvent('onError', {
        phase: 'command',
        requestId: lastEmbedCommandId,
        reason: 'command-failed',
        message: message
      });
    });
  return embedCommandQueue;
}

function markEmbedControlReady() {
  if (embedControlReady) return;
  embedControlReady = true;
  postEmbedEvent('abrplayer:ready');
  // Report the initial mute state once the control channel is live, so a
  // parent that starts the player with muted=1 also receives onMute.
  if (typeof playerMuted !== 'undefined' && playerMuted) notifyMuteChange(true);
  while (pendingEmbedCommands.length) {
    enqueueEmbedCommand(pendingEmbedCommands.shift());
  }
}

window.addEventListener('message', function (event) {
  if (!window.parent || event.source !== window.parent) return;
  const command = normalizeEmbedMessage(event.data);
  if (!command) return;
  if (!embedControlReady) {
    pendingEmbedCommands.push(command);
    return;
  }
  enqueueEmbedCommand(command);
});

function buildSelectableStreams() {
  return SITE_OPTIONS.map(site => ({ name: site.value, label: site.value }));
}

function buildSelectableViews() {
  return VIEW_OPTIONS.map(view => ({ name: view.value, label: view.value }));
}

async function refreshQualityLevels() {
  window.__abrPlayContext = { site: pageSiteName, view: pageViewName };
  const urls = await getPlayWebrtcUrls(pageSiteName, pageViewName);
  window.__abrLevelUrls = urls || null;
  // Always build the four derived stream names (same rule as the other view);
  // the fetched map is an override for admin-configured addresses.
  availableQualityLevels = QUALITY_LEVEL_ORDER.slice();
  pageStreamNames = streamNamesFromSelection(pageSiteName, pageViewName, availableQualityLevels);
  setStreamLadder(pageSiteName, streamNamesForPlayback(pageStreamNames));
}

async function populateStreamSelect(siteName, viewName) {
  pageSiteName = normalizeSiteName(siteName);
  pageViewName = normalizeViewName(viewName);
  await refreshQualityLevels();

  const select = document.getElementById('stream-select');
  if (!select) return;

  select.innerHTML = '';
  for (const site of buildSelectableStreams()) {
    select.add(new Option(site.label, site.name, false, site.name === pageSiteName));
  }
  select.value = pageSiteName;

  if (typeof M !== 'undefined') {
    const inst = M.FormSelect.getInstance(select);
    if (inst) inst.destroy();
    M.FormSelect.init(select);
  }

  populateViewSelect();
  populateQualitySelect();
}

function syncCdnSelectValue() {
  ['cdn-line-select', 'cdn-line-select-manual'].forEach((id) => {
    const select = document.getElementById(id);
    if (!select) return;
    select.value = id === 'cdn-line-select' ? pageCdnChoice : pageCdnLine;
    if (typeof M !== 'undefined') {
      const inst = M.FormSelect.getInstance(select);
      if (inst) inst.destroy();
      M.FormSelect.init(select);
    }
  });
}

function populateCdnSelect() {
  syncCdnSelectValue();
}

function setCdnLine(value) {
  const choice = normalizeCdnChoice(value);
  if (choice === pageCdnChoice) return;
  cancelPlayAttempt();
  pageCdnChoice = choice;
  restartCdnLine(choice === 'auto' ? preferredCdnLine() : choice, false);
}

function restartCdnLine(line, continueCdnStartup) {
  selectCdnLine(line);
  syncCdnSelectValue();
  if (pageMode === 'apidoc') return;

  playRequestSeq++;
  // Keep the current frame visible while the other CDN line starts up.
  if (typeof freezeLastFrame === 'function') freezeLastFrame();
  destroyPlayer();
  if (typeof clearCanvas === 'function') clearCanvas();
  autoSelectActive = false;
  if (monitorTimer) { clearInterval(monitorTimer); monitorTimer = null; }
  startPlayTime = 0;
  currentWebrtcUrl = null;
  const webrtcInput = document.getElementById('webrtc');
  if (webrtcInput) webrtcInput.value = '';
  $('.stat-info').hide();
  $('ul.stat').empty();

  // Rebuild the quality dropdown for the new CDN line. destroyPlayer() now
  // clobbers #quality-select synchronously (PpcdnPlayer.destroy() calls the
  // SDK's raw sync exit), so a synchronous rebuild afterwards wins.
  populateQualitySelect();
  populateManualQualitySelect();

  if (pageMode === 'manual') {
    updateManualWebrtcUrlPreview();
    $('#startPlay').trigger('click');
  } else {
    updateAutoWebrtcUrlPreview();
    startSelectedQuality(continueCdnStartup);
  }
}

function populateViewSelect() {
  const select = document.getElementById('view-select');
  if (!select) return;

  select.innerHTML = '';
  for (const view of buildSelectableViews()) {
    select.add(new Option(view.label, view.name, false, view.name === pageViewName));
  }
  select.value = pageViewName;

  if (typeof M !== 'undefined') {
    const inst = M.FormSelect.getInstance(select);
    if (inst) inst.destroy();
    M.FormSelect.init(select);
  }
}

function resetPpcdnQualitySelect(select) {
  // The pplayer SDK drives #quality-select as a plain native <select> (it
  // rewrites innerHTML + value on TRACKS_INFO). Materialize hides native
  // selects globally (select{display:none}), so drop the wrapper and mark it
  // browser-default so the SDK can manipulate it directly. The tencent line
  // removes this class and re-inits Materialize in populateQualitySelect().
  if (typeof M !== 'undefined') {
    const inst = M.FormSelect.getInstance(select);
    if (inst) inst.destroy();
  }
  select.classList.add('browser-default');
  select.innerHTML = '';
  const isHttpStream = pageProtocol !== 'webrtc';
  select.add(new Option(isHttpStream ? 'Source' : 'Auto (ABR)', 'auto', true, true));
  select.value = 'auto';
  if (isHttpStream) select.disabled = true;
}

function populateQualitySelect() {
  const select = document.getElementById('quality-select');
  if (!select) return;
  if (pageCdnLine === 'ppcdn') {
    // The pplayer SDK populates #quality-select from the server's TRACKS_INFO
    // list; show a placeholder until it arrives.
    resetPpcdnQualitySelect(select);
    return;
  }

  const choices = ['auto', ...QUALITY_LEVEL_ORDER, 'bottom'];

  const wanted = normalizeQualityChoice(getCookie('phil_quality_choice') || select.value || 'auto');
  const current = choices.includes(wanted) ? wanted : 'auto';
  select.classList.remove('browser-default');
  select.disabled = false;
  select.innerHTML = '';
  for (const value of choices) {
    select.add(new Option(QUALITY_LABELS[value] || value, value, false, value === current));
  }
  select.value = current;

  if (typeof M !== 'undefined') {
    const inst = M.FormSelect.getInstance(select);
    if (inst) inst.destroy();
    M.FormSelect.init(select);
  }
}

function selectedQualityLevel() {
  return normalizeQualityChoice($('#quality-select').val() || getCookie('phil_quality_choice'));
}

function populateManualQualitySelect() {
  const select = document.getElementById('manual-quality-select');
  if (!select) return;
  if (pageCdnLine === 'ppcdn') {
    resetPpcdnQualitySelect(select);
    return;
  }

  const current = normalizeQualityChoice(getCookie('phil_manual_quality_choice') || select.value || 'auto');
  select.classList.remove('browser-default');
  select.disabled = false;
  select.innerHTML = '';
  for (const value of ['auto', 'original', 'high', 'standard', 'economic', 'bottom']) {
    select.add(new Option(QUALITY_LABELS[value] || value, value, false, value === current));
  }
  select.value = current;

  if (typeof M !== 'undefined') {
    const inst = M.FormSelect.getInstance(select);
    if (inst) inst.destroy();
    M.FormSelect.init(select);
  }
}

function selectedManualQualityLevel() {
  return normalizeQualityChoice($('#manual-quality-select').val() || getCookie('phil_manual_quality_choice'));
}

// Applies the manual quality-level selector as a suffix on the typed
// "app/streamName" path's last segment. 'auto' plays the path exactly as
// typed (no suffix stripped/added). Any existing known quality suffix is
// stripped before applying a non-auto level, so re-selecting a different
// level doesn't stack suffixes (e.g. "foo_standard_economic").
function applyManualQualitySuffix(rawPath, quality) {
  quality = normalizeQualityChoice(quality);
  if (quality === 'auto') return rawPath;

  const idx = rawPath.lastIndexOf('/');
  const appPart = idx >= 0 ? rawPath.slice(0, idx + 1) : '';
  const streamPart = (idx >= 0 ? rawPath.slice(idx + 1) : rawPath)
    .replace(/_(high|standard_hevc|standard|economic|audio)$/i, '');
  const suffix = MANUAL_QUALITY_SUFFIX[quality] || '';
  return `${appPart}${streamPart}${suffix}`;
}

function streamForQualityLevel(quality) {
  quality = normalizeQualityChoice(quality);
  if (quality === 'auto') return null;
  if (quality === 'bottom') return pageStreamNames && pageStreamNames.bottom;
  return (pageStreamNames && pageStreamNames[quality]) || getPreferredStreamForQuality(quality) || CONFIG.DEFAULT_FALLBACK_STREAM;
}

function previewGridStreamForQuality(quality) {
  quality = normalizeQualityChoice(quality);
  if (quality === 'bottom' && typeof getPlaybackStreamForRequest === 'function') {
    return getPlaybackStreamForRequest(streamForQualityLevel('bottom'));
  }
  if (quality === 'standard') return getPreferredStreamForQuality('standard') || streamForQualityLevel('standard');
  return streamForQualityLevel(quality);
}

// Auto mode starts from the quality the viewer last watched, if the ABR saved
// one (never 1440p or audio-only, see savedAbrStartQuality). Without a saved
// value it keeps the historical 720p fast start.
function pickInitialAutoStream(preferredQuality) {
  // Saving power: a remembered 1080p start is not worth the decode cost on a
  // low battery, and the ABR would stop climbing there anyway.
  if (preferredQuality && ABRState.lowPowerMode
      && getQualityRank(preferredQuality) > getQualityRank(CONFIG.LOW_POWER_MAX_QUALITY)) {
    preferredQuality = CONFIG.LOW_POWER_MAX_QUALITY;
  }
  if (preferredQuality) {
    const preferred = getPreferredStreamForQuality(preferredQuality);
    if (preferred) return preferred;
  }
  return getPreferredStreamForQuality('standard')
    || getPreferredStreamForQuality('original')
    || getPreferredStreamForQuality('high')
    || getPreferredStreamForQuality('economic')
    || CONFIG.DEFAULT_FALLBACK_STREAM;
}

let autoPreviewRequestId = 0;

// Refresh the URL field as soon as Auto mode has a complete site/view/quality
// selection. This is intentionally independent of player initialization so
// capability detection cannot delay the visible signed URL.
async function updateAutoWebrtcUrlPreview() {
  if (pageMode !== 'auto') return;
  if (pageProtocol !== 'webrtc') return updateHttpStreamUrlPreview(false);
  if (pageCdnLine === 'ppcdn') {
    await updatePpcdnAutoWebrtcUrlPreview();
    return;
  }
  const quality = selectedQualityLevel();
  let stream = quality === 'auto'
    ? pickInitialAutoStream()
    : previewGridStreamForQuality(quality);
  stream = streamNameForPlayback(stream);
  if (!stream) return;

  const playbackStream = typeof getPlaybackStreamForRequest === 'function'
    ? getPlaybackStreamForRequest(stream)
    : stream;
  const profile = typeof getStreamProfile === 'function' ? getStreamProfile(stream) : null;
  let level = profile ? getQualityKey(profile) : quality;
  if (level === 'bottom' || level === 'auto') level = 'standard';
  const requestId = ++autoPreviewRequestId;
  let url = await getWebrtcUrlForLevel(level);
  if (!url) url = await getWebrtcUrl(playbackStream);
  if (requestId !== autoPreviewRequestId || pageMode !== 'auto' || pageProtocol !== 'webrtc') return;
  const input = document.getElementById('webrtc');
  if (input) input.value = url || '';
}

function streamNameForPlayback(streamName) {
  const value = (streamName || '').trim();
  if (!value) return '';
  return window.__useLegacyStreamNames ? legacyStreamName(value) : value;
}

function syncStreamSelectValue(streamName) {
  const select = document.getElementById('stream-select');
  if (!select) return;
  const siteName = normalizeSiteName(streamName || pageSiteName);
  if ([...select.options].some(option => option.value === siteName)) {
    select.value = siteName;
    if (typeof M !== 'undefined') {
      const inst = M.FormSelect.getInstance(select);
      if (inst) inst.destroy();
      M.FormSelect.init(select);
    }
  }
}

function syncViewSelectValue(viewName) {
  const select = document.getElementById('view-select');
  if (!select) return;
  const selectedView = normalizeViewName(viewName || pageViewName);
  if ([...select.options].some(option => option.value === selectedView)) {
    select.value = selectedView;
    if (typeof M !== 'undefined') {
      const inst = M.FormSelect.getInstance(select);
      if (inst) inst.destroy();
      M.FormSelect.init(select);
    }
  }
}

function clearSavedStreamChoice() {
  setCookie('phil_stream_choice', '', -1);
  setCookie('phil_stream_url', '', -1);
}

async function startLevelStream(level) {
  beginPlayAttempt();
  const requestSeq = ++playRequestSeq;
  console.log('[Init] Checking capabilities...');
  await initStatApiConfig();
  await detectHevcCapability();

  const streamName = (pageStreamNames && pageStreamNames[level]) || level;
  // Prefer the backend-resolved level URL, then fall back to signing the
  // stream name derived with the same site/view rule as the other view.
  let url = await getWebrtcUrlForLevel(level);
  if (!url && streamName) {
    url = await getWebrtcUrl(streamName);
  }
  if (requestSeq !== playRequestSeq) return;
  if (!url) {
    console.error(`Level start failed: no URL for ${level}`);
    notifyPlayFailure({
      reason: 'no-url',
      message: `no playback URL for level ${level}`,
      level: level,
      stream: streamName || ''
    });
    return;
  }
  autoSelectActive = false;
  if (typeof describePlaybackUrlForLog === 'function') {
    console.log(`[Init] target URL: ${describePlaybackUrlForLog(url)}`);
  }
  ABRState.currentStream = streamName;
  syncStreamSelectValue(streamName);
  syncViewSelectValue(viewNameFromStream(streamName));
  currentWebrtcUrl = url;
  const webrtcInput = document.getElementById('webrtc');
  if (webrtcInput) webrtcInput.value = url;
  attachPlayer({
    source: url,
    quality: level,
    audioOnly: false,
    audioOnlySourceStream: ''
  });
}

async function startSelectedQuality(continueCdnStartup = false) {
  if (!continueCdnStartup) {
    cancelCdnStartup();
    if (pageCdnChoice === 'auto' && pageMode === 'auto') cdnStartup = { tried: new Set(), timer: null };
  }
  if (cdnStartup) {
    const startup = cdnStartup;
    startup.tried.add(pageCdnLine);
    startup.timer = setTimeout(() => {
      if (cdnStartup !== startup) return;
      notifyPlayFailure({ reason: 'timeout', message: `CDN did not start within ${CDN_STARTUP_TIMEOUT_MS} ms` });
    }, CDN_STARTUP_TIMEOUT_MS);
  }
  updateLivePreview();
  if (pageProtocol !== 'webrtc') {
    await startHttpStream(false);
    return;
  }
  if (pageCdnLine === 'ppcdn') {
    await startPpcdnQuality();
    return;
  }
  const quality = selectedQualityLevel();
  setCookie('phil_quality_choice', quality, 1);
  if (quality === 'auto') {
    await startSiteAbr(pageSiteName);
    return;
  }
  if (quality === 'bottom') {
    await startManualStream(streamForQualityLevel('bottom'));
    return;
  }
  await startLevelStream(quality);
}

async function selectSite(siteName) {
  cancelPlayAttempt();
  playRequestSeq++;
  livePreview.stop();
  const previousSiteName = pageSiteName;
  pageSiteName = normalizeSiteName(siteName);
  pageViewName = defaultViewForSite(pageSiteName);
  setCookie('phil_site_choice', pageSiteName, 1);
  setCookie('phil_view_choice', pageViewName, 1);
  if (pageSiteName !== previousSiteName) clearSavedStreamChoice();
  await refreshQualityLevels();
  populateQualitySelect();
  syncStreamSelectValue(pageSiteName);
  syncViewSelectValue(pageViewName);
  // Auto-play on site change
  if (typeof freezeLastFrame === 'function') freezeLastFrame();
  destroyPlayer();
  if (typeof clearCanvas === 'function') clearCanvas();
  currentWebrtcUrl = null;
  var webrtcInput = document.getElementById('webrtc');
  if (webrtcInput) webrtcInput.value = '';
  updateAutoWebrtcUrlPreview();
  startSelectedQuality();
}

async function selectView(viewName) {
  cancelPlayAttempt();
  playRequestSeq++;
  livePreview.stop();
  const previousViewName = pageViewName;
  pageViewName = normalizeViewName(viewName);
  setCookie('phil_view_choice', pageViewName, 1);
  if (pageViewName !== previousViewName) clearSavedStreamChoice();
  await refreshQualityLevels();
  populateQualitySelect();
  syncViewSelectValue(pageViewName);
  // Auto-play on view change
  if (typeof freezeLastFrame === 'function') freezeLastFrame();
  destroyPlayer();
  if (typeof clearCanvas === 'function') clearCanvas();
  currentWebrtcUrl = null;
  var webrtcInput = document.getElementById('webrtc');
  if (webrtcInput) webrtcInput.value = '';
  updateAutoWebrtcUrlPreview();
  startSelectedQuality();
}

function applyLegacyStreamNameMode() {
  window.__useLegacyStreamNames = true;
  pageStreamNames = streamNamesFromSelection(pageSiteName, pageViewName);
  setStreamLadder(pageSiteName, streamNamesForPlayback(pageStreamNames));
}

async function startSiteAbr(siteName) {
  beginPlayAttempt();
  const requestSeq = ++playRequestSeq;
  console.log('[Init] Checking capabilities...');
  await initStatApiConfig();
  await detectHevcCapability();
  if (requestSeq !== playRequestSeq) return;

  if (siteName && normalizeSiteName(siteName) !== pageSiteName) {
    await selectSite(siteName);
  }
  setStreamLadder(pageSiteName, streamNamesForPlayback(pageStreamNames));
  autoSelectActive = true;
  setCookie('phil_quality_choice', 'auto', 1);

  const restartQuality = savedAbrStartQuality();
  const pick = pickInitialAutoStream(restartQuality);

  ABRState.currentStream = pick;
  syncStreamSelectValue(pick);
  syncViewSelectValue(viewNameFromStream(pick));
  console.log(`[Init] selected site=${pageSiteName}, view=${pageViewName}, quality=auto, restartQuality=${restartQuality || 'default(720p)'}, stream=${pick}`);
  const playbackStream = typeof getPlaybackStreamForRequest === 'function'
      ? getPlaybackStreamForRequest(pick)
      : pick;
  const profile = getStreamProfile(pick);
  let level = profile ? getQualityKey(profile) : 'standard';
  if (level === 'bottom' || level === 'auto') level = 'standard';
  let url = await getWebrtcUrlForLevel(level);
  if (!url) url = await getWebrtcUrl(playbackStream);
  // A cold start on a weak link can lose the URL request at the exact moment
  // the embed opens. Without a retry that ends in onError with no player at
  // all, so there is nothing for the start watchdog to supervise yet.
  if (!url) {
      console.warn(`[Init] no URL for ${pick} on the first try; retrying in 1200 ms.`);
      await new Promise(resolve => setTimeout(resolve, 1200));
      if (requestSeq !== playRequestSeq) return;
      url = await getWebrtcUrlForLevel(level);
      if (!url) url = await getWebrtcUrl(playbackStream);
  }
  if (requestSeq !== playRequestSeq) return;

  if (url) {
      currentWebrtcUrl = url;
      document.getElementById('webrtc').value = url;
      attachPlayer({
        source: url,
        audioOnly: isAudioOnlyStream(pick, ''),
        audioOnlySourceStream: playbackStream,
        initialStart: true
      });
  } else {
      console.error('Auto start failed: No URL');
      notifyPlayFailure({
        reason: 'no-url',
        message: 'no playback URL for the selected site/view',
        stream: pick
      });
  }

  startMonitorLoop();
}

function setPageMode(mode) {
  cancelPlayAttempt();
  livePreview.stop();
  playRequestSeq++;
  pageMode = mode === 'manual' ? 'manual' : 'auto';
  const isManual = pageMode === 'manual';

  const navAuto = document.getElementById('navAutoPlay');
  const navManual = document.getElementById('navManualPlay');
  const navApiDoc = document.getElementById('navApiDoc');
  if (navAuto) navAuto.classList.toggle('active', !isManual);
  if (navManual) navManual.classList.toggle('active', isManual);
  if (navApiDoc) navApiDoc.classList.remove('active');

  const playerPage = document.querySelector('.player-page');
  const apiDocPage = document.getElementById('apiDocPage');
  if (playerPage) playerPage.style.display = '';
  if (apiDocPage) apiDocPage.style.display = 'none';

  const autoRow = document.getElementById('autoSelectorRow');
  const manualRow = document.getElementById('manualSelectorRow');
  if (autoRow) autoRow.style.display = isManual ? 'none' : '';
  if (manualRow) manualRow.style.display = isManual ? '' : 'none';

  // Destroy the current player whenever the mode is switched.
  destroyPlayer();
  if (typeof clearCanvas === 'function') clearCanvas();
  autoSelectActive = false;
  if (monitorTimer) { clearInterval(monitorTimer); monitorTimer = null; }
  startPlayTime = 0;
  currentWebrtcUrl = null;
  const webrtcInput = document.getElementById('webrtc');
  if (webrtcInput) webrtcInput.value = '';
  $('.stat-info').hide();
  $('ul.stat').empty();

  if (isManual) {
    populateManualQualitySelect();
    updateManualWebrtcUrlPreview();
  } else {
    // The ppcdn SDK's exit() resets #quality-select when the player is torn
    // down, so rebuild the auto ladder when returning to auto mode.
    populateQualitySelect();
    updateAutoWebrtcUrlPreview();
  }
}

function setApiDocPage() {
  cancelPlayAttempt();
  livePreview.stop();
  playRequestSeq++;
  pageMode = 'apidoc';
  const navAuto = document.getElementById('navAutoPlay');
  const navManual = document.getElementById('navManualPlay');
  const navApiDoc = document.getElementById('navApiDoc');
  if (navAuto) navAuto.classList.remove('active');
  if (navManual) navManual.classList.remove('active');
  if (navApiDoc) navApiDoc.classList.add('active');

  const playerPage = document.querySelector('.player-page');
  const apiDocPage = document.getElementById('apiDocPage');
  if (playerPage) playerPage.style.display = 'none';
  if (apiDocPage) apiDocPage.style.display = '';

  destroyPlayer();
  autoSelectActive = false;
  if (monitorTimer) { clearInterval(monitorTimer); monitorTimer = null; }
  startPlayTime = 0;
  currentWebrtcUrl = null;
}

let manualPreviewRequestId = 0;

// Only fills the read-only webrtc preview field from the current manual path
// input; does not attach a player. Guards against stale async responses when
// the path is edited quickly or the user switches back to auto mode.
async function updateManualWebrtcUrlPreview() {
  if (pageProtocol !== 'webrtc') return updateHttpStreamUrlPreview(true);
  if (pageCdnLine === 'ppcdn') {
    await updatePpcdnManualWebrtcUrlPreview();
    return;
  }
  const input = document.getElementById('manual-path');
  const webrtcInput = document.getElementById('webrtc');
  const rawPath = input ? input.value.trim().replace(/^\/+|\/+$/g, '') : '';
  if (!rawPath) {
    if (webrtcInput) webrtcInput.value = '';
    return;
  }

  const path = applyManualQualitySuffix(rawPath, selectedManualQualityLevel());
  const requestId = ++manualPreviewRequestId;
  const url = await getWebrtcUrlForPath(path);
  if (requestId !== manualPreviewRequestId || pageMode !== 'manual' || pageProtocol !== 'webrtc') return;
  if (webrtcInput) webrtcInput.value = url || '';
}

async function startManualPath() {
  if (pageProtocol !== 'webrtc') {
    await startHttpStream(true);
    return;
  }
  if (pageCdnLine === 'ppcdn') {
    await startPpcdnManualPath();
    return;
  }
  beginPlayAttempt();
  const input = document.getElementById('manual-path');
  const rawPath = input ? input.value.trim().replace(/^\/+|\/+$/g, '') : '';
  if (!rawPath) {
    console.error('[Manual] empty stream path');
    notifyPlayFailure({
      reason: 'missing-stream',
      message: 'manual stream path is empty'
    });
    return;
  }

  const requestSeq = ++playRequestSeq;
  console.log('[Init] Checking capabilities...');
  await initStatApiConfig();
  await detectHevcCapability();

  const quality = selectedManualQualityLevel();
  const path = applyManualQualitySuffix(rawPath, quality);
  autoSelectActive = false;
  ABRState.currentStream = path.replace(/\//g, '_');
  setCookie('phil_manual_path', rawPath, 1);
  setCookie('phil_manual_quality_choice', quality, 1);
  console.log(`[Init] manual play path=${path} (quality=${quality})`);

  const url = await getWebrtcUrlForPath(path);
  if (requestSeq !== playRequestSeq) return;
  if (url) {
      currentWebrtcUrl = url;
      const webrtcInput = document.getElementById('webrtc');
      if (webrtcInput) webrtcInput.value = url;
      attachPlayer({
        source: url,
        quality,
        audioOnly: quality === 'bottom',
        audioOnlySourceStream: ''
      });
  } else {
      console.error('Manual start failed: No URL');
      notifyPlayFailure({
        reason: 'no-url',
        message: `no playback URL for manual path ${path}`,
        stream: path
      });
  }
}

async function startManualStream(streamName) {
  streamName = streamNameForPlayback(streamName);
  if (!streamName) {
    beginPlayAttempt();
    notifyPlayFailure({
      reason: 'missing-stream',
      message: 'no stream selected'
    });
    return;
  }
  beginPlayAttempt();

  const requestSeq = ++playRequestSeq;
  console.log('[Init] Checking capabilities...');
  await initStatApiConfig();
  await detectHevcCapability();

  setStreamLadder(pageSiteName, streamNamesForPlayback(pageStreamNames));
  autoSelectActive = false;
  ABRState.currentStream = streamName;
  syncStreamSelectValue(streamName);
  syncViewSelectValue(viewNameFromStream(streamName));
  const profile = getStreamProfile(streamName);
  if (profile) setCookie('phil_quality_choice', getQualityKey(profile), 1);
  console.log(`[Init] selected site=${pageSiteName}, view=${pageViewName}, quality=${profile ? getQualityKey(profile) : 'unknown'}, stream=${streamName}`);

  const playbackStream = typeof getPlaybackStreamForRequest === 'function'
      ? getPlaybackStreamForRequest(streamName)
      : streamName;
  const profileKey = profile ? getQualityKey(profile) : 'standard';
  const level = (profileKey === 'bottom' || profileKey === 'auto') ? 'standard' : profileKey;
  let url = await getWebrtcUrlForLevel(level);
  if (!url) url = await getWebrtcUrl(playbackStream);
  if (requestSeq !== playRequestSeq) return;
  if (url) {
      currentWebrtcUrl = url;
      document.getElementById('webrtc').value = url;
      attachPlayer({
        source: url,
        audioOnly: isAudioOnlyStream(streamName, ''),
        audioOnlySourceStream: playbackStream
      });
  } else {
      console.error('Manual start failed: No URL');
      notifyPlayFailure({
        reason: 'no-url',
        message: `no playback URL for stream ${streamName}`,
        stream: streamName
      });
  }
}

function ppcdnBaseStream() {
  return streamBaseNameForSiteView(pageSiteName, pageViewName);
}

function validateHttpStreamUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('An HTTP playback URL is required'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Playback requires an HTTP or HTTPS URL');
  }
  return url.href;
}

const TENCENT_HLS_ABR_TEMPLATE = 'httpflvabr';

async function resolveHttpStreamSource(manual, protocol) {
  const rawPath = manual ? (document.getElementById('manual-path')?.value || '').trim() : '';
  const quality = manual ? selectedManualQualityLevel() : selectedQualityLevel();
  const audioOnly = quality === 'bottom';
  if (manual && !rawPath) throw new Error('Enter a stream path or playback URL');
  if (manual && /^https?:\/\//i.test(rawPath)) {
    const url = validateHttpStreamUrl(rawPath);
    const stream = decodeURIComponent(new URL(url).pathname.split('/').pop() || '').replace(/\.(?:flv|m3u8)$/i, '');
    return { url, stream, quality, audioOnly, connectionType: null };
  }

  if (pageCdnLine === 'ppcdn') {
    const stream = manual ? rawPath.replace(/^\/+|\/+$/g, '').split('/').at(-1) : ppcdnBaseStream();
    if (!stream) throw new Error('Select a PPCDN stream');
    const url = await window.PpcdnPlayer.resolveHttpStreamUrl(stream, protocol);
    return { url, stream, quality: 'auto', audioOnly: false, edgeNodeName: new URL(url).host };
  }

  if (!manual && protocol === 'hls' && quality === 'auto') {
    const stream = streamBaseNameForSiteView(pageSiteName, pageViewName);
    if (!stream) throw new Error('Select a Tencent stream');
    const source = `${stream}_${TENCENT_HLS_ABR_TEMPLATE}`;
    const url = await getTencentHttpStreamUrl({ stream: source }, protocol);
    return { url: validateHttpStreamUrl(url), stream: source, quality, audioOnly };
  }

  const level = quality === 'auto' || audioOnly ? 'standard' : quality;
  const path = manual ? applyManualQualitySuffix(rawPath.replace(/^\/+|\/+$/g, ''), quality) : '';
  if (manual && !path) throw new Error('Enter a Tencent stream path');
  const stream = manual ? path.split('/').at(-1) :
    getBareStreamNameFromUrl(window.__abrLevelUrls?.[level]) || streamNameForPlayback(streamForQualityLevel(level));
  if (!stream) throw new Error('Select a Tencent stream');
  const url = await getTencentHttpStreamUrl(path ? { path } : { stream }, protocol);
  return { url: validateHttpStreamUrl(url), stream, quality: audioOnly ? 'bottom' : level, audioOnly };
}

let httpStreamPreviewSeq = 0;

async function updateHttpStreamUrlPreview(manual) {
  const input = document.getElementById('webrtc');
  if (!input) return;
  const seq = ++httpStreamPreviewSeq;
  const requestSeq = playRequestSeq;
  const protocol = pageProtocol;
  let url = '';
  try { ({ url } = await resolveHttpStreamSource(manual, protocol)); } catch { /* Start reports resolution errors. */ }
  if (seq === httpStreamPreviewSeq && requestSeq === playRequestSeq && pageProtocol === protocol) input.value = url;
}

async function startHttpStream(manual) {
  beginPlayAttempt();
  const requestSeq = ++playRequestSeq;
  const protocol = pageProtocol;
  const isCurrent = () => requestSeq === playRequestSeq && pageProtocol === protocol;
  destroyPlayer();
  currentWebrtcUrl = null;
  lastPlayStats = null;
  renderPlayStats(null);
  autoSelectActive = false;
  ppcdnAudioOnly = false;
  armPlayResultTimer(PPCDN_RESULT_TIMEOUT_MS);
  const startedAt = Date.now();

  const fail = message => {
    if (!isCurrent()) return;
    console.warn(`[${protocol.toUpperCase()}] ${message}`);
    destroyPlayer();
    lastPlayStats = null;
    renderPlayStats(null);
    notifyPlayFailure({ reason: `${protocol}-error`, message });
  };

  try {
    const { url, stream, quality, audioOnly, connectionType = 'edge-node', edgeNodeName } =
      await resolveHttpStreamSource(manual, protocol);
    if (!isCurrent()) return;
    if (manual) {
      const path = document.getElementById('manual-path').value.trim();
      if (!/^https?:\/\//i.test(path)) setCookie('phil_manual_path', path, 1);
    }
    ABRState.currentStream = stream;
    const input = document.getElementById('webrtc');
    if (input) input.value = url;
    const video = createVideoElementIfMissing();
    if (!video) throw new Error('Playback video element is unavailable');
    updateCanvasProfile(stream);
    setVideoPlaybackVisible(!audioOnly);
    applyPlayerAudioSettings();
    reattachFrozenFrame();
    if (audioOnly) renderAudioFallbackSnapshot(stream);
    const playbackInfo = { stream, streamSource: stream, quality, audioOnly };
    const stats = { connectionType, edgeNodeName, stallCount: 0 };
    const sampleFps = createPlaybackFpsSampler();
    const lowFpsStall = createLowFpsStallTracker();
    showPlayStats(stats);

    await window.HttpStreamPlayer.play(video, {
      protocol, url, audioOnly,
      onPlaying(first) {
        if (!isCurrent()) return;
        hideAutoplayBlockedPrompt();
        startPlayDurationReporting(url);
        if (!first) return;
        const loadTimeMs = Date.now() - startedAt;
        if (!audioOnly && video.videoWidth && video.videoHeight) {
          stats.loadTimeMs = loadTimeMs;
          showPlayStats(stats);
        }
        ApiPostStartPlay(url, true, 'ok', loadTimeMs, -1, supportsHEVC(), quality, protocol);
        notifyPlaySuccess({ ...playbackInfo, loadTimeMs, resolution: `${video.videoWidth}x${video.videoHeight}` });
      },
      onPause() {
        lowFpsStall.reset();
        sampleFps(null);
        stopPlayDurationReporting();
      },
      onLag(duration, bufferingSince) {
        if (!isCurrent() || duration < PLAYBACK_LAG_REPORT_MS) return;
        if (!lowFpsStall.countedBuffering(bufferingSince)) stats.stallCount++;
        // A measured buffering event has its own duration and count. Start a
        // fresh FPS window so those same stopped frames cannot count twice.
        sampleFps(null);
        showPlayStats(stats);
        ApiPostPlayLag(url, duration);
      },
      onStats({ video: videoStats, audio, started, bufferingSince = null }) {
        if (!isCurrent()) return;
        const videoPlaying = started && !audioOnly && !document.hidden && !video.paused && videoStats?.resolution;
        if (!videoPlaying) lowFpsStall.reset();
        const presentedFrames = Number.isFinite(videoStats?.totalFrames)
          ? videoStats.totalFrames - (videoStats.droppedFrames ?? 0) : null;
        const frames = videoPlaying ? video.webkitDecodedFrameCount ?? presentedFrames : null;
        const fps = sampleFps(frames);
        if (lowFpsStall.observe(fps, bufferingSince)) logLowFpsStall(fps, ++stats.stallCount);
        Object.assign(stats, {
          videoCodec: videoStats?.codec,
          resolution: videoStats?.resolution,
          fps,
          audioCodec: audio?.codec,
        });
        showPlayStats(stats);
      },
      onBlocked(resume) {
        const prompt = document.getElementById('autoplay-blocked');
        if (prompt) {
          const button = prompt.querySelector('button');
          if (button) button.onclick = resume;
          prompt.hidden = false;
        }
        notifyAutoplayBlocked(playbackInfo);
      },
      onError: fail,
    });
  } catch (error) {
    fail(error.message);
  }
}

// ppcdn's play() promise resolves once the WHEP session is negotiated, not
// when the first frame is painted. Poll the SDK's <video> to report the real
// playback result.
function watchPpcdnPlaybackStart(streamName, startedAt) {
  clearPpcdnStartPoll();
  const host = document.getElementById('ppcdn-player');
  if (!host) {
    notifyPlayFailure({
      reason: 'player-init-failed',
      message: 'ppcdn player container is missing',
      stream: streamName
    });
    return;
  }
  const attemptSeq = playResultSeq;
  const check = function () {
    if (playResultSeq !== attemptSeq) return;
    if (playResultSettled) {
      clearPpcdnStartPoll();
      return;
    }
    const video = host.querySelector('video');
    if (!video) return;
    if (video.readyState >= 2 && !video.paused) {
      const width = video.videoWidth || 0;
      const height = video.videoHeight || 0;
      notifyPlaySuccess({
        stream: streamName,
        resolution: width > 0 && height > 0 ? `${width}x${height}` : 'unknown',
        audioOnly: false,
        loadTimeMs: Date.now() - (startedAt || Date.now())
      });
    }
  };
  ppcdnStartPollTimer = setInterval(check, 400);
  check();
}

// The SDK labels the audio track "Audio Opus"; say "Audio only" instead so it
// reads as a playback mode (tencent's `bottom`) and not as a codec detail.
function labelPpcdnAudioOption() {
  if (pageCdnLine !== 'ppcdn' || ppcdnAudioTrackId === null) return;
  const select = document.getElementById('quality-select');
  if (!select) return;
  for (const option of select.options) {
    if (String(option.value) === String(ppcdnAudioTrackId)) {
      option.text = 'Audio only';
      option.title = 'Play audio only (video paused)';
    }
  }
}

// updateLayerSelectUI() rebuilds #quality-select on every TRACKS_INFO and on
// every ABR_MODE reply, so a one-shot relabel would be undone by the reply to
// the first SELECT_LAYER. Watch children instead (option text edits are not a
// childList change of the select itself).
let ppcdnQualityObserver = null;
function watchPpcdnQualityOptions() {
  if (ppcdnQualityObserver || typeof MutationObserver === 'undefined') return;
  const select = document.getElementById('quality-select');
  if (!select) return;
  ppcdnQualityObserver = new MutationObserver(function () {
    labelPpcdnAudioOption();
  });
  ppcdnQualityObserver.observe(select, { childList: true });
}

// ppcdn switches its simulcast layer inside the SDK, so there is no new
// <video> and no `playing` event to hook. The SDK's onTracksInfo callback is
// that signal (wired in js/ppcdn/ppcdn.js): the cover has been replaced by
// the new layer, so reveal the player. It also refreshes the audio-only label
// and the pinned id for the new session's ladder.
window.onPpcdnTracksInfo = function (tracks, activeId) {
  if (pageCdnLine !== 'ppcdn' || pageProtocol !== 'webrtc') return;
  const audio = (tracks || []).find(function (t) { return t && t.type === 'audio'; });
  ppcdnAudioTrackId = audio ? audio.id : null;
  labelPpcdnAudioOption();
  watchPpcdnQualityOptions();
  if (!(typeof isFrameFrozen === 'function' && isFrameFrozen())) return;
  // Give the new layer a moment to actually paint before revealing it.
  setTimeout(function () {
    if (pageProtocol === 'webrtc' && typeof unfreezeLastFrame === 'function') unfreezeLastFrame();
  }, 400);
};

// --- ppcdn layer ownership --------------------------------------------------
// The pplayer SDK selects its initial layer and runs its own WebRTC ABR.
// The page restores the viewer's pinned layer across session rebuilds.
function ppcdnStartQuality(streamName) {
  // A layer the viewer pinned by hand survives the session rebuild: the SDK
  // resolves the label against the new session's ladder and queues it until
  // TRACKS_INFO arrives, so the new session lands on the same layer.
  const pin = ppcdnPinnedLayer;
  if (pin && pin.label && (!streamName || pin.stream === streamName)) {
    console.log(`[ppcdn] restoring the pinned layer ${pin.label} on the new session`);
    return pin.label;
  }
  return null;
}

function attachPpcdn(config, streamName) {
  destroyPlayer();
  // A new session starts from the page's own quality choice again; the audio
  // track id will be re-learned from TRACKS_INFO.
  ppcdnAudioOnly = false;
  // The SDK resolves its own WHEP URL via ppcenter; show the appId/streamName
  // in the read-only field (no backend-resolved URL to display).
  const webrtcInput = document.getElementById('webrtc');
  if (webrtcInput) webrtcInput.value = config.appId ? `${config.appId}/${streamName}` : (streamName || '');
  startPlayTime = Date.now();
  armPlayResultTimer(PPCDN_RESULT_TIMEOUT_MS);
  // Use the SDK's stream flow (appId/streamName) so it also starts TimeSync and
  // reads the in-band SEI timestamp, giving a real (non-estimate) P2P delay.
  // Force H264: the SDK's own codec probe treats "HEVC decode available" as
  // "use HEVC", but on many machines that's software decode, which drops FPS.
  // The official demo's default stream is also "/h264".
  const sdkStream = config.appId ? `${config.appId}/${streamName}/h264` : streamName;
  const playOptions = {
    stream: sdkStream,
    ppcenter: config.ppcenter,
    p2p: false,
    streamName: streamName,
    // The SDK mounts its own <video>; it must be muted/unmuted to match the
    // page (URL ?muted=, setmuted command, saved cookie).
    muted: !!playerMuted
  };
  // Omit `quality` unless the viewer pinned a layer: the SDK treats it as a
  // manual pick (which would disable its own ABR), so in auto mode layer
  // selection must be left to the SDK.
  const startQuality = ppcdnStartQuality(streamName);
  if (startQuality) playOptions.quality = startQuality;
  const attemptSeq = playResultSeq;
  const requestSeq = playRequestSeq;
  const isCurrent = () => requestSeq === playRequestSeq && attemptSeq === playResultSeq && pageCdnLine === 'ppcdn';
  window.PpcdnPlayer.play(playOptions).then(function () {
    if (!isCurrent()) return;
    if (typeof updateMuteButton === 'function') updateMuteButton();
    watchPpcdnPlaybackStart(streamName, startPlayTime);
  }).catch(function (err) {
    if (!isCurrent()) return;
    console.error('[ppcdn] play failed:', err && err.message ? err.message : err);
    ABRState.lastErrorTime = Date.now();
    ABRState.lastErrorCode = err && err.message;
    notifyPlayFailure({
      reason: 'play-failed',
      message: String(err && err.message || err || 'ppcdn play failed'),
      stream: streamName
    });
  });
}

async function startPpcdnStream(streamName) {
  beginPlayAttempt();
  if (!window.PpcdnPlayer) {
    console.error('[ppcdn] pplayer SDK unavailable');
    notifyPlayFailure({
      reason: 'sdk-unavailable',
      message: 'ppcdn player SDK is unavailable',
      stream: streamName
    });
    return;
  }
  const requestSeq = ++playRequestSeq;
  console.log('[Init] Checking capabilities...');
  await initStatApiConfig();
  await detectHevcCapability();
  if (requestSeq !== playRequestSeq) return;
  autoSelectActive = true;
  ABRState.currentStream = streamName;
  setCookie('phil_stream_choice', streamName, 1);

  const config = await window.PpcdnPlayer.resolveConfig();
  if (requestSeq !== playRequestSeq) return;
  if (!config || !config.appId || !config.ppcenter) {
    console.error('[ppcdn] start failed: missing appId/ppcenter config');
    notifyPlayFailure({
      reason: 'missing-config',
      message: 'ppcdn appId/ppcenter config is missing',
      stream: streamName
    });
    return;
  }
  attachPpcdn(config, streamName);
}

async function startPpcdnQuality() {
  await startPpcdnStream(ppcdnBaseStream());
}

// --- ppcdn session recovery after backgrounding -----------------------------
// The SDK's control WebSocket lives inside the vendored player and is not
// exposed; its state is mirrored on the hidden #wsStatus dot (`ws-connected` /
// `ws-disconnected`). Backgrounding the page/app can cost the session: the
// server-side WS drops (its 30s ping/35s pong deadline) and, if the Edge also
// loses the WHEP session, the SDK waits for its reader to fail before it
// rebuilds - with a long audio-only detour in between. On the way back to the
// foreground, rebuild the session as soon as the control channel is known dead.
let ppcdnHiddenAt = 0;
let ppcdnSessionRebuildAt = 0;

function ppcdnControlChannelConnected() {
  const dot = document.getElementById('wsStatus');
  if (!dot) return true; // SDK UI not mounted: nothing to judge
  return dot.classList.contains('ws-connected')
    && !dot.classList.contains('ws-disconnected');
}

function rebuildPpcdnSessionAfterVisibility() {
  if (pageCdnLine !== 'ppcdn' || pageProtocol !== 'webrtc') return;
  if (!window.PpcdnPlayer || typeof window.PpcdnPlayer.isActive !== 'function'
      || !window.PpcdnPlayer.isActive()) return;
  if (pageEmbeddedMode && pagePreviewMode === 'grid') return;
  if (ppcdnControlChannelConnected()) return;
  const now = Date.now();
  if (now - ppcdnSessionRebuildAt < 10000) return;
  ppcdnSessionRebuildAt = now;
  console.log('[ppcdn] visible with the control channel down; rebuilding the session');
  if (typeof freezeLastFrame === 'function' && freezeLastFrame()
      && typeof scheduleFrameReveal === 'function') {
    scheduleFrameReveal(2000);
  }
  const restart = pageMode === 'manual' ? startPpcdnManualPath : startSelectedQuality;
  Promise.resolve()
    .then(function () { return restart(); })
    .catch(function (err) {
      console.warn('[ppcdn] session rebuild after visibility change failed:',
        err && err.message ? err.message : err);
    });
}

document.addEventListener('visibilitychange', function () {
  if (document.hidden) {
    resetTencentFpsStats();
    ppcdnHiddenAt = Date.now();
    return;
  }
  if (!ppcdnHiddenAt) return;
  const hiddenFor = Date.now() - ppcdnHiddenAt;
  ppcdnHiddenAt = 0;
  // Ignore quick tab flips: the page was not suspended long enough for the
  // control channel to expire, and a rebuild would interrupt playback.
  if (hiddenFor < 3000) return;
  rebuildPpcdnSessionAfterVisibility();
});

async function startPpcdnManualPath() {
  beginPlayAttempt();
  const input = document.getElementById('manual-path');
  const rawPath = input ? input.value.trim().replace(/^\/+|\/+$/g, '') : '';
  if (!rawPath) {
    console.error('[Manual] empty stream path');
    notifyPlayFailure({
      reason: 'missing-stream',
      message: 'manual stream path is empty'
    });
    return;
  }
  setCookie('phil_manual_path', rawPath, 1);
  if (!window.PpcdnPlayer) {
    console.error('[ppcdn] pplayer SDK unavailable');
    notifyPlayFailure({
      reason: 'sdk-unavailable',
      message: 'ppcdn player SDK is unavailable'
    });
    return;
  }
  const requestSeq = ++playRequestSeq;
  console.log('[Init] Checking capabilities...');
  await initStatApiConfig();
  await detectHevcCapability();
  autoSelectActive = true;
  const streamName = rawPath.split('/').filter(Boolean).pop() || rawPath.replace(/\//g, '_');
  ABRState.currentStream = streamName;
  const config = await window.PpcdnPlayer.resolveConfig();
  if (requestSeq !== playRequestSeq) return;
  if (!config || !config.appId || !config.ppcenter) {
    console.error('[Manual] ppcdn start failed: missing appId/ppcenter config');
    notifyPlayFailure({
      reason: 'missing-config',
      message: 'ppcdn appId/ppcenter config is missing',
      stream: streamName
    });
    return;
  }
  attachPpcdn(config, streamName);
}

async function updatePpcdnAutoWebrtcUrlPreview() {
  const input = document.getElementById('webrtc');
  if (!input) return;
  const stream = ppcdnBaseStream();
  if (!stream) {
    input.value = '';
    return;
  }
  const config = await window.PpcdnPlayer.resolveConfig();
  if (pageMode !== 'auto' || pageProtocol !== 'webrtc') return;
  input.value = config && config.appId ? `${config.appId}/${stream}` : stream;
}

async function updatePpcdnManualWebrtcUrlPreview() {
  const input = document.getElementById('manual-path');
  const webrtcInput = document.getElementById('webrtc');
  if (!webrtcInput) return;
  const rawPath = input ? input.value.trim().replace(/^\/+|\/+$/g, '') : '';
  if (!rawPath || !window.PpcdnPlayer) {
    webrtcInput.value = '';
    return;
  }
  const streamName = rawPath.split('/').filter(Boolean).pop() || rawPath.replace(/\//g, '_');
  const config = await window.PpcdnPlayer.resolveConfig();
  if (pageMode !== 'manual' || pageProtocol !== 'webrtc') return;
  webrtcInput.value = config && config.appId ? `${config.appId}/${streamName}` : streamName;
}

function clearPreviewGridPlayers() {
  for (const player of previewGridPlayers) {
    clearTencentIceTransport(player);
    try {
      if (player && typeof player.dispose === 'function') player.dispose();
      else if (player && typeof player.destroy === 'function') player.destroy();
    } catch (e) {}
  }
  previewGridPlayers = [];
}

function reportPreviewGridResult(grid) {
  if (!grid || playResultSettled) return;
  const tiles = grid.querySelectorAll('.preview-grid-tile');
  if (!tiles.length) return;
  const playing = grid.querySelectorAll('.preview-grid-tile.is-playing').length;
  const errored = grid.querySelectorAll('.preview-grid-tile.is-error').length;
  if (playing > 0) {
    notifyPlaySuccess({
      mode: 'grid',
      playingTiles: playing,
      failedTiles: errored,
      totalTiles: tiles.length
    });
  } else if (errored === tiles.length) {
    notifyPlayFailure({
      mode: 'grid',
      reason: 'all-streams-failed',
      message: 'no preview grid stream started',
      failedTiles: errored,
      totalTiles: tiles.length
    });
  }
}

function setPreviewTileState(tile, state, message) {
  if (!tile) return;
  tile.classList.remove('is-loading', 'is-playing', 'is-error');
  tile.classList.add(`is-${state}`);
  const status = tile.querySelector('.preview-grid-status');
  if (status) status.textContent = message || state;
  if (state === 'playing' || state === 'error') {
    const grid = tile.closest ? tile.closest('.preview-grid') : null;
    reportPreviewGridResult(grid);
  }
}

function isRecoverablePreviewPlayError(err) {
  const name = String(err && err.name || '').toLowerCase();
  const message = String(err && err.message || '').toLowerCase();
  return name === 'aborterror' || message.includes('interrupted by a call to pause');
}

function togglePreviewGridTileZoom(grid, tile) {
  if (!grid || !tile) return;
  const alreadyZoomed = grid.classList.contains('is-zoomed') && tile.classList.contains('is-zoomed');
  grid.classList.toggle('is-zoomed', !alreadyZoomed);
  grid.querySelectorAll('.preview-grid-tile.is-zoomed').forEach(function(item) {
    item.classList.remove('is-zoomed');
  });
  if (!alreadyZoomed) {
    tile.classList.add('is-zoomed');
  }
}

async function startPreviewGrid() {
  if (pageProtocol !== 'webrtc') {
    await startSelectedQuality();
    return;
  }
  if (pageCdnLine === 'ppcdn') {
    // ppcdn is a single simulcast stream, so the multi-stream preview grid
    // does not apply; just play it (the SDK owns its own video/stats).
    await startPpcdnQuality();
    return;
  }
  clearPreviewGridPlayers();
  destroyPlayer();
  beginPlayAttempt();
  armPlayResultTimer(PREVIEW_GRID_RESULT_TIMEOUT_MS);
  await detectHevcCapability();
  setStreamLadder(pageSiteName, streamNamesForPlayback(pageStreamNames));
  if (typeof setPlayerMuted === 'function') setPlayerMuted(true);

  const host = document.querySelector('.player-card') || document.body;
  host.innerHTML = '<div id="preview-grid" class="preview-grid"></div>';
  const grid = document.getElementById('preview-grid');
  if (!grid) {
    notifyPlayFailure({
      reason: 'grid-init-failed',
      message: 'preview grid container is missing'
    });
    return;
  }

  const specs = [
    { label: 'Original', quality: 'original' },
    { label: 'High', quality: 'high' },
    { label: 'Standard', quality: 'standard' },
    { label: 'Economic', quality: 'economic' },
    { label: 'audio', quality: 'bottom' }
  ];

  await Promise.all(specs.map(async function(spec, index) {
    const stream = previewGridStreamForQuality(spec.quality);
    const audioOnly = spec.quality === 'bottom';
    const tile = document.createElement('div');
    const playerId = `preview-grid-player-${index}`;
    tile.className = 'preview-grid-tile is-loading';
    tile.innerHTML = `
      <div class="preview-grid-title">
        <span>${spec.label}</span>
        <small>${stream || 'no stream'}</small>
      </div>
      <video id="${playerId}" class="preview-grid-video" playsinline webkit-playsinline muted></video>
      <div class="preview-grid-audio-label">${audioOnly ? 'audio only via 720P' : ''}</div>
      <div class="preview-grid-error-mark">X</div>
      <div class="preview-grid-status">loading</div>
    `;
    grid.appendChild(tile);
    tile.addEventListener('dblclick', function(event) {
      event.preventDefault();
      togglePreviewGridTileZoom(grid, tile);
    });

    if (!stream) {
      setPreviewTileState(tile, 'error', 'no stream');
      return;
    }

    const level = spec.quality === 'bottom' ? 'standard' : spec.quality;
    let url = await getWebrtcUrlForLevel(level);
    if (!url) url = await getWebrtcUrl(stream);
    if (!url) {
      setPreviewTileState(tile, 'error', 'no url');
      return;
    }

    try {
      let connectingTimer = null;
      let failTimer = null;
      const player = new TCPlayer(playerId, {
        autoplay: true,
        muted: true,
        webrtcConfig: {
          connectTimeout: 12,
          connectRetryDelay: 2,
          connectRetryCount: 2,
          receiveVideo: !audioOnly,
          receiveAudio: true,
          fallback: false,
          showLog: false
        },
        language: 'zh-CN',
        reportable: false,
        sources: [url]
      });
      previewGridPlayers.push(player);
      configureTencentIceTransport(player, spec.quality);
      configureTencentPlayoutBuffer(player, 200);
      connectingTimer = setTimeout(function() {
        if (!tile.classList.contains('is-playing') && !tile.classList.contains('is-error')) {
          setPreviewTileState(tile, 'loading', 'connecting');
        }
      }, PREVIEW_GRID_CONNECTING_NOTICE_MS);
      failTimer = setTimeout(function() {
        if (!tile.classList.contains('is-playing')) {
          setPreviewTileState(tile, 'error', 'timeout');
        }
      }, PREVIEW_GRID_HARD_TIMEOUT_MS);
      player.on('playing', function() {
        if (connectingTimer) clearTimeout(connectingTimer);
        if (failTimer) clearTimeout(failTimer);
        setPreviewTileState(tile, 'playing', 'playing');
      });
      player.on('error', function(event) {
        if (connectingTimer) clearTimeout(connectingTimer);
        if (failTimer) clearTimeout(failTimer);
        const code = event && event.data && event.data.code;
        setPreviewTileState(tile, 'error', code ? `error ${code}` : 'error');
      });
      player.ready(function() {
        try {
          if (typeof player.muted === 'function') player.muted(true);
          if (typeof player.volume === 'function') player.volume(0);
          const result = player.play && player.play();
          if (result && typeof result.catch === 'function') {
            result.catch(function(err) {
              if (isRecoverablePreviewPlayError(err)) {
                if (!tile.classList.contains('is-playing') && !tile.classList.contains('is-error')) {
                  setPreviewTileState(tile, 'loading', 'starting');
                }
                return;
              }
              setPreviewTileState(tile, 'error', err && err.message ? err.message : 'play rejected');
            });
          }
        } catch (err) {
          setPreviewTileState(tile, 'error', err && err.message ? err.message : 'play failed');
        }
      });
    } catch (err) {
      setPreviewTileState(tile, 'error', err && err.message ? err.message : 'init failed');
    }
  }));
}

document.addEventListener('mousedown', function (event) {
  // TCPlayer toggles playback on the video element's left mousedown.
  if (event.button === 0 && event.target.matches?.('.live-stage video.vjs-tech')) {
    event.stopPropagation();
  }
}, true);

// The ppcdn SDK's own ABR owns layer selection. The page only records what
// the viewer picked by hand - the layer label (track ids are session-scoped)
// so a session rebuild can restore it, and whether that pick is the audio-only
// track so manual switches do not freeze the picture for nothing.
document.addEventListener('change', function (event) {
  const select = event.target;
  if (!select || select.id !== 'quality-select') return;
  if (pageCdnLine !== 'ppcdn') return;
  const value = String(select.value || '').trim();
  if (value === '' || value === 'auto' || value === '-1') {
    ppcdnAudioOnly = false;
    ppcdnPinnedLayer = null;
    return;
  }
  ppcdnAudioOnly = ppcdnAudioTrackId !== null && value === String(ppcdnAudioTrackId);
  if (ppcdnAudioOnly) {
    livePreview.stop();
    // The SDK's applyLayerSelection() pauses video and resumes audio on the
    // Edge control channel.
    console.log('[ppcdn] audio-only selected; video paused, audio continues');
    ppcdnPinnedLayer = null;
  } else {
    // Remember a hand-picked layer by label (not track id: ids are only
    // meaningful within one session) so a session rebuild can restore it.
    const option = select.options[select.selectedIndex];
    const label = option ? String(option.text || '').trim() : '';
    ppcdnPinnedLayer = label ? { stream: ABRState.currentStream, label: label } : null;
  }
}, true);

$('#quality-select').on('change', async function() {
  if (pageCdnLine === 'ppcdn') {
    const value = String($(this).val() || '').trim();
    if (value === '' || value === 'auto' || value === '-1') {
      // "Auto (ABR)": the SDK's own ABR resumes, so keep the current frame.
      return;
    }
    // The viewer pinned a layer: the SDK applies it (its own change listener,
    // see applyLayerSelection). There is no new <video> and no `playing`
    // event, so cover the switch and reveal it via onTracksInfo or a short
    // timer (see scheduleFrameReveal). Audio-only does not change what is on
    // screen (video is merely paused), so leave it alone.
    if (!ppcdnAudioOnly && typeof freezeLastFrame === 'function' && freezeLastFrame()) {
      if (typeof scheduleFrameReveal === 'function') scheduleFrameReveal(900);
    }
    return;
  }
  const quality = selectedQualityLevel();
  setCookie('phil_quality_choice', quality, 1);
  clearSavedStreamChoice();
  // Cover the player with the frame that is still on screen: the switch
  // rebuilds the <video>, so nothing can be captured after this point.
  if (typeof freezeLastFrame === 'function') freezeLastFrame();
  currentWebrtcUrl = null;
  const webrtcInput = document.getElementById('webrtc');
  if (webrtcInput) webrtcInput.value = '';
  updateAutoWebrtcUrlPreview();
  await startSelectedQuality();
});

$('#stream-select').on('change', debounce(async function() {
  selectSite($('#stream-select').val());
}, 400));

$('#view-select').on('change', debounce(async function() {
  selectView($('#view-select').val());
}, 400));

$('#cdn-line-select').on('change', function() {
  setCdnLine($('#cdn-line-select').val());
});

$('#cdn-line-select-manual').on('change', function() {
  setCdnLine($('#cdn-line-select-manual').val());
});

$('#protocol-select, #manual-protocol-select').on('change', function() {
  setPlaybackProtocol(this.value);
});

$('#startPlay').on('click', async function() {
  if (typeof freezeLastFrame === 'function') freezeLastFrame();
  destroyPlayer();
  if (typeof clearCanvas === 'function') clearCanvas();
  currentWebrtcUrl = null;
  const webrtcInput = document.getElementById('webrtc');
  if (webrtcInput) webrtcInput.value = '';
  if (pageMode === 'manual') {
    await startManualPath();
  } else {
    await startSelectedQuality();
  }
});

$('#stopPlay').on('click', function() {
  livePreview.stop();
  playRequestSeq++;
  if (typeof cancelPlayAttempt === 'function') cancelPlayAttempt();
  if (typeof unfreezeLastFrame === 'function') unfreezeLastFrame();
  destroyPlayer();
  if (typeof clearCanvas === 'function') clearCanvas();
  autoSelectActive = false;
  if (monitorTimer) { clearInterval(monitorTimer); monitorTimer = null; }
  startPlayTime = 0;
  lastPlayStats = null;

  $('.stat-info').hide();
  $('ul.stat').empty();
});

$('#navAutoPlay').on('click', async function(event) {
  event.preventDefault();
  if (pageMode === 'auto') return;
  setPageMode('auto');
  await startSelectedQuality();
});

$('#navManualPlay').on('click', function(event) {
  event.preventDefault();
  if (pageMode === 'manual') return;
  setPageMode('manual');
});

$('#navApiDoc').on('click', function(event) {
  event.preventDefault();
  if (pageMode === 'apidoc') return;
  setApiDocPage();
});

$('#manual-path').on('keydown', function(event) {
  if (event.key === 'Enter') {
    event.preventDefault();
    $('#startPlay').trigger('click');
  }
});

$('#manual-path').on('input', debounce(function() {
  updateManualWebrtcUrlPreview();
}, 300));

$('#manual-quality-select').on('change', async function() {
  if (pageCdnLine === 'ppcdn') {
    return;
  }
  setCookie('phil_manual_quality_choice', selectedManualQualityLevel(), 1);
  await updateManualWebrtcUrlPreview();
  if (pageMode === 'manual') {
    $('#startPlay').trigger('click');
  }
});

let lastPlayStats = null;
let tencentStallCount = 0;
let tencentStats = null;

function showPlayStats(stats) {
  lastPlayStats = stats;
  renderPlayStats(stats);
}

function refreshTencentPlayStats(player) {
  if (pageProtocol !== 'webrtc' || player !== tcplayer) return;
  if (tencentStats?.player !== player) {
    tencentStats = {
      player, sampleFps: createPlaybackFpsSampler(), lowFpsStall: createLowFpsStallTracker(),
      data: { connectionType: 'edge-node' },
    };
    player.on('pause', () => resetTencentFpsStats(player));
  }
  const stats = tencentStats.data;
  stats.stallCount = tencentStallCount;
  stats.loadTimeMs = player.__abrVideoLoadTimeMs;
  showPlayStats(stats);
}

function resetTencentFpsStats(player = tencentStats?.player) {
  if (!tencentStats || tencentStats.player !== player) return;
  resetTencentMediaQuality(player);
  player.__abrUpgradeTrialMonitorAt = 0;
  player.__abrStatsSample = (player.__abrStatsSample || 0) + 1;
  tencentStats.sampleFps(null);
  tencentStats.lowFpsStall.reset();
  tencentStats.previousVideoReport = null;
  tencentStats.previousAudioReport = null;
  tencentStats.data.fps = null;
}

function tencentBufferingSince(player) {
  const since = Math.min(player.__abrBufferingSince || Infinity, player.__abrVideoStallSince || Infinity);
  return Number.isFinite(since) ? since : null;
}

function onTencentPlaybackStall(player) {
  if (pageProtocol !== 'webrtc' || player !== tcplayer) return;
  if (tencentStats?.player === player) {
    if (!tencentStats.lowFpsStall.countedBuffering(tencentBufferingSince(player))) tencentStallCount++;
    player.__abrStatsSample = (player.__abrStatsSample || 0) + 1;
    tencentStats.sampleFps(null);
  } else {
    tencentStallCount++;
  }
  refreshTencentPlayStats(player);
}

function logTencentDecodeSample(report, previous, audio, previousAudio, pair) {
  const elapsed = (report?.timestamp - previous?.timestamp) / 1000;
  if (!(elapsed > 0 && elapsed <= 3)) return;
  const delta = (key, current = report, prior = previous) => {
    const value = current?.[key] - prior?.[key];
    return Number.isFinite(value) && value >= 0 ? value : null;
  };
  const perFrameMs = (value, frames) => value !== null && frames > 0 ? (value * 1000 / frames).toFixed(1) : '-';
  const decoded = delta('framesDecoded');
  const emitted = delta('jitterBufferEmittedCount');
  const sameAudioReport = audio?.id && audio.id === previousAudio?.id;
  const audioEmitted = sameAudioReport ? delta('jitterBufferEmittedCount', audio, previousAudio) : null;
  const audioTarget = sameAudioReport ? delta('jitterBufferTargetDelay', audio, previousAudio) : null;
  const audioMin = sameAudioReport ? delta('jitterBufferMinimumDelay', audio, previousAudio) : null;
  const avOffset = audio?.estimatedPlayoutTimestamp > 0 && report.estimatedPlayoutTimestamp > 0
    ? (audio.estimatedPlayoutTimestamp - report.estimatedPlayoutTimestamp).toFixed(1) : '-';
  const rtt = pair?.currentRoundTripTime > 0 ? (pair.currentRoundTripTime * 1000).toFixed(1) : '-';
  console.log(`[Tencent-Decode] interval=${elapsed.toFixed(2)}s received=${delta('framesReceived') ?? '-'} ` +
    `jitterOut=${emitted ?? '-'} decoded=${decoded ?? '-'} dropped=${delta('framesDropped') ?? '-'} ` +
    `jitterDelayMs=${perFrameMs(delta('jitterBufferDelay'), emitted)} ` +
    `jitterTargetMs=${perFrameMs(delta('jitterBufferTargetDelay'), emitted)} ` +
    `jitterMinMs=${perFrameMs(delta('jitterBufferMinimumDelay'), emitted)} ` +
    `decodeMsPerFrame=${perFrameMs(delta('totalDecodeTime'), decoded)} rttMs=${rtt} ` +
    `audioTargetMs=${perFrameMs(audioTarget, audioEmitted)} audioMinMs=${perFrameMs(audioMin, audioEmitted)} ` +
    `audioMinusVideoMs=${avOffset} nack=${delta('nackCount') ?? '-'} pli=${delta('pliCount') ?? '-'}`);
}

async function onPlayStats(data, player) {
  if (pageProtocol !== 'webrtc' || player !== tcplayer) return;
  const sample = player.__abrStatsSample = (player.__abrStatsSample || 0) + 1;
  const pc = getTencentPlaybackPeer(player);
  let rtcStats;
  try {
    rtcStats = await pc?.getStats();
  } catch { /* TCPlayer may be replacing the peer connection. */ }
  if (pageProtocol !== 'webrtc' || player !== tcplayer || sample !== player.__abrStatsSample ||
    pc !== getTencentPlaybackPeer(player)) return;

  let video;
  let audio;
  let transport;
  let selectedPair;
  const nominatedPairs = [];
  rtcStats?.forEach(report => {
    if (report.type === 'inbound-rtp' && !report.isRemote) {
      const kind = report.kind || report.mediaType;
      if (kind === 'video') video = report;
      if (kind === 'audio') audio = report;
    } else if (report.type === 'transport' && report.selectedCandidatePairId) {
      transport ??= report;
    } else if (report.type === 'candidate-pair' && report.state === 'succeeded') {
      if (report.selected) selectedPair = report;
      if (report.nominated) nominatedPairs.push(report);
    }
  });
  const mediaTransport = rtcStats?.get(video?.transportId || audio?.transportId) || transport;
  const pair = rtcStats?.get(mediaTransport?.selectedCandidatePairId) || selectedPair ||
    (nominatedPairs.length === 1 ? nominatedPairs[0] : null);
  const codec = report => rtcStats?.get(report?.codecId)?.mimeType?.split('/')[1];
  const audioOnly = localAudioOnlyMode || isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl);
  const width = audioOnly ? 0 : player.videoWidth() || video?.frameWidth;
  const height = audioOnly ? 0 : player.videoHeight() || video?.frameHeight;
  const audioData = data?.audio || data?.audioStats || data?.webrtc?.audio || data?.stats?.audio;
  const videoPlaying = !audioOnly && !document.hidden && !player.paused() && canReportTencentStall(player);
  const videoFrames = !videoPlaying
    ? null : video?.framesDecoded ?? data?.video?.framesDecoded;
  const toKbps = bitrate => Number.isFinite(bitrate) ? bitrate / 1000 : null;

  if (tencentStats?.player !== player) refreshTencentPlayStats(player);
  if (tencentStats.peer !== pc || tencentStats.videoId !== video?.id) {
    tencentStats.peer = pc;
    tencentStats.videoId = video?.id;
    tencentStats.iceProtocol = null;
    tencentStats.sampleFps(null);
    tencentStats.previousVideoReport = null;
    tencentStats.previousAudioReport = null;
  }
  const iceProtocol = rtcStats?.get(pair?.remoteCandidateId)?.protocol ||
    rtcStats?.get(pair?.localCandidateId)?.protocol;
  if (iceProtocol && tencentStats.iceProtocol !== iceProtocol) {
    tencentStats.iceProtocol = iceProtocol;
    console.log(`[Tencent-ICE] transport=${iceProtocol} stream=${ABRState.currentStream || '-'}`);
  }
  const previousVideo = tencentStats.previousVideoReport;
  const previousAudio = tencentStats.previousAudioReport;
  tencentStats.previousVideoReport = videoPlaying ? video : null;
  tencentStats.previousAudioReport = videoPlaying ? audio : null;
  if (!videoPlaying) tencentStats.lowFpsStall.reset();
  const fps = tencentStats.sampleFps(videoFrames);
  if (tencentStats.lowFpsStall.observe(fps, tencentBufferingSince(player))) {
    logLowFpsStall(fps, ++tencentStallCount);
    logTencentDecodeSample(video, previousVideo, audio, previousAudio, pair);
  }
  Object.assign(tencentStats.data, {
    videoCodec: audioOnly ? null : codec(video),
    resolution: width && height ? `${width}x${height}` : null,
    videoKbps: audioOnly ? null : toKbps(data?.video?.bitrate),
    fps,
    audioCodec: codec(audio),
    audioKbps: toKbps(audioData?.bitrate ?? audioData?.audioBitrate),
    jitterMs: Number.isFinite(audio?.jitter) ? audio.jitter * 1000 : null,
    rttMs: pair?.currentRoundTripTime > 0 ? pair.currentRoundTripTime * 1000 : null,
  });
  refreshTencentPlayStats(player);
  observeTencentMediaQuality(player, {
    peer: pc, pairId: pair?.id, protocol: iceProtocol, video, audio, audioOnly, fps,
    rtt: pair?.currentRoundTripTime
  });
}

function renderPlayStats(stats) {
  const data = stats || {};
  const metric = (value, unit, digits = 0) =>
    Number.isFinite(value) && value >= 0 ? `${value.toFixed(digits)}${unit}` : null;
  const sections = [
    ['Connection', {
      Type: data.connectionType,
      'edge-node-name': data.edgeNodeName,
    }],
    ['Video', {
      Codec: data.videoCodec,
      Resolution: data.resolution,
      'Recv Bitrate': metric(data.videoKbps, ' kbps'),
      'FPS (5s avg)': metric(data.fps, '', 1),
    }],
    ['Audio', {
      Codec: data.audioCodec,
      'Recv Bitrate': metric(data.audioKbps, ' kbps'),
      Jitter: metric(data.jitterMs, ' ms', 1),
    }],
    ['Network', {
      'Video Load Time': metric(data.loadTimeMs, ' ms'),
      'RTT (media)': data.rttMs > 0 && data.rttMs < 1 ? '<1 ms' : metric(data.rttMs, ' ms', 1),
      'P2P Delay': null,
      'Stall Count': metric(data.stallCount, ''),
    }],
  ];

  $('ul.stat').html(sections.map(([title, rows]) => {
    const html = Object.entries(rows).map(([label, value]) =>
      `<div class="stat-row"><span class="stat-key">${label}:</span><span class="stat-val">${escapeStatText(value || 'N/A')}</span></div>`
    ).join('');
    return `<li class="stat-group"><div class="stat-title">${title}</div>${html}</li>`;
  }).join(''));
}

function escapeStatText(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

$('#snapshotPlay').on('click', function() {
  if (pageCdnLine === 'ppcdn' && pageProtocol === 'webrtc') {
    window.PpcdnPlayer.snapshot().catch(function(){});
    return;
  }
  if (typeof downloadVideoSnapshot === 'function') {
    downloadVideoSnapshot(pageSiteName);
  }
});

let recordStatusTimer = null;

function updateRecordStatus() {
  const el = document.getElementById('recordStatus');
  if (!el) return;
  if (typeof isRecordingActive === 'function' && isRecordingActive()) {
    const total = typeof RECORD_MAX_DURATION_MS !== 'undefined' ? RECORD_MAX_DURATION_MS : 60000;
    const elapsed = typeof recorderState !== 'undefined' ? Math.max(0, Date.now() - recorderState.startAt) : 0;
    const fmt = ms => {
      const s = Math.floor(ms / 1000);
      return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    };
    el.textContent = `● REC ${fmt(elapsed)}/${fmt(total)}`;
    el.style.display = 'inline-block';
    return true;
  }
  el.style.display = 'none';
  return false;
}

$('#recordPlay').on('click', function() {
  if (pageCdnLine === 'ppcdn' && pageProtocol === 'webrtc') {
    window.PpcdnPlayer.record().catch(function(){});
    return;
  }
  if (typeof toggleRecording === 'function') {
    const started = toggleRecording(pageSiteName);
    if (started) {
      updateRecordStatus();
      if (recordStatusTimer) clearInterval(recordStatusTimer);
      recordStatusTimer = setInterval(updateRecordStatus, 500);
    } else {
      updateRecordStatus();
      if (recordStatusTimer) { clearInterval(recordStatusTimer); recordStatusTimer = null; }
    }
  }
});

$('#showStat').on('click', function() {
  if (pageCdnLine === 'ppcdn' && pageProtocol === 'webrtc') {
    ppcdnStatsVisible = !ppcdnStatsVisible;
    window.PpcdnPlayer.toggleStats(ppcdnStatsVisible);
    return;
  }
  if (!$('ul.stat').children().length) {
    renderPlayStats(lastPlayStats);
  }
  const panel = $('.stat-info');
  panel.css({
    'z-index': 120,
    'display': panel.is(':visible') ? 'none' : 'block'
  });
});
$('#mutePlay').on('click', function() {
  if (typeof togglePlayerMuted === 'function') togglePlayerMuted();
});
$('#playerVolume').on('input', function() {
  if (typeof setPlayerVolumePercent === 'function') setPlayerVolumePercent(this.value);
});
$('.close-icon').on('click', function() { $('.stat-info').hide(); });
$('#enterFullScreen').on('click', function() {
  if (pageCdnLine === 'ppcdn' && pageProtocol === 'webrtc') {
    window.PpcdnPlayer.fullscreen().catch(function(){});
    return;
  }
  try {
    const presentationFullscreen = pageProtocol === 'webrtc' && window.WebRtcPresentation?.fullscreen();
    if (presentationFullscreen) presentationFullscreen.catch(() => {});
    else if (tcplayer) tcplayer.requestFullscreen(true);
    else {
      const vid = getActiveVideoElement();
      if (vid && typeof vid.requestFullscreen === 'function') vid.requestFullscreen();
    }
  } catch(e){}
});

function updateLivePreview(options) {
  if (pageMode !== 'auto' || (pageEmbeddedMode && pagePreviewMode === 'grid') || selectedQualityLevel() === 'bottom') {
    livePreview.stop();
    return;
  }
  livePreview.start(pageSiteName, pageViewName, options);
}

document.addEventListener('DOMContentLoaded', async function() {
    // Battery / page-suspension handling (low power mode, screen lock, tab
    // freeze). Idempotent, and deliberately before playback starts.
    if (typeof initPowerMonitor === 'function') initPowerMonitor();
    // Not on the playback-critical path - fetch in parallel, don't block startup.
    if (typeof initRecordDurationConfig === 'function') initRecordDurationConfig();
    const params = new URLSearchParams(window.location.search);
    applyEmbeddedMode(params);
    initPlaybackStatContext(params);
    pageProtocol = normalizePlaybackProtocol(params.get('protocol'));
    syncProtocolSelects();
    pageCdnChoice = normalizeCdnChoice(params.get('cdn'));
    selectCdnLine(pageCdnChoice === 'auto' ? preferredCdnLine() : pageCdnChoice);
    populateCdnSelect();
    const querySite = params.get('site') || '';
    const site = querySite || getCookie('phil_site_choice') || currentSiteName;
    const view = params.get('view') || viewNameFromStream(params.get('high') || querySite) || defaultViewForSite(site);
    const quality = params.get('quality');
    await initStatApiConfig();
    if (quality) setCookie('phil_quality_choice', normalizeQualityChoice(quality), 1);
    await populateStreamSelect(site, view);
    const queryStreamNames = streamNamesFromParams(params, pageStreamNames);
    if (queryStreamNames !== pageStreamNames) {
      pageStreamNames = queryStreamNames;
      setStreamLadder(pageSiteName, streamNamesForPlayback(pageStreamNames));
      console.log(`[Init] applied stream ladder from URL: high=${pageStreamNames.high || ''}, standard=${pageStreamNames.standard || ''}, standardHevc=${pageStreamNames.standardHevc || ''}, economic=${pageStreamNames.economic || ''}, bottom=${pageStreamNames.bottom || ''}`);
    }
    const manualPathInput = document.getElementById('manual-path');
    if (manualPathInput) {
      const savedManualPath = getCookie('phil_manual_path');
      if (savedManualPath) manualPathInput.value = savedManualPath;
    }
    if (typeof updateMuteButton === 'function') updateMuteButton();
    if (typeof updateVolumeControl === 'function') updateVolumeControl();
    setNextPlayTrigger('load');
    if (pageEmbeddedMode && pagePreviewMode === 'grid') {
      await startPreviewGrid();
      markEmbedControlReady();
      return;
    }
    updateAutoWebrtcUrlPreview();
    // A page load has no user gesture. Browsers may reject an audible play()
    // even after the WebRTC connection is receiving media. Start muted; the
    // viewer can unmute explicitly.
    if ((pageEmbeddedMode && isTruthyParam(params.get('autoplay'))) || !pageEmbeddedMode) {
      if (!playerMuted && typeof setPlayerMuted === 'function') {
        console.log('[PlayerAudio] starting autoplay muted; use the volume button to enable sound.');
        setPlayerMuted(true);
      }
      await startSelectedQuality();
    }
    markEmbedControlReady();
});
window.addEventListener('beforeunload', function(){ cancelPlayAttempt(); destroyPlayer(); });

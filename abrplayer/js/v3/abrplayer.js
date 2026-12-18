const CONFIG = {
  DEBUG: new URLSearchParams(window.location?.search).getAll('debug').includes('verbose'),
  SCRIPT_VERSION: 'v1.5.37',
  MONITOR_INTERVAL_MS: 2000,
  ABR_LOG_INTERVAL_MS: 60000,
  MEDIA_SAMPLE_MAX_MS: 3000,
  MEDIA_STARTUP_OBSERVATION_MS: 60000,
  MEDIA_SETTLE_MS: 4000,
  MEDIA_DOWNGRADE_MS: 3000,
  MEDIA_UPGRADE_HEALTHY_MS: 25000,
  ORIGINAL_UPGRADE_HEALTHY_MS: 120000,
  ORIGINAL_UPGRADE_FPS_AVERAGE: 28,
  MEDIA_DELAY_BASELINE_MS: 5000,
  UPGRADE_PROBATION_MS: 15000,
  UPGRADE_PROBATION_HEALTHY_MS: 12000,
  UPGRADE_PROBATION_LIMIT_MS: 20000,
  UPGRADE_STATS_TIMEOUT_MS: 30000,
  AUDIO_DEBUG_LOG_INTERVAL_MS: 60000,
  LOG_NORMAL_AUDIO_STATS: false,
  // The SDK emits 1001-1008 for every connect/retry attempt; on a weak link
  // that is a line every second. They are still recorded on the player (the
  // switch watchdog counts them as progress) and only this log is muted.
  LOG_WEBRTC_EVENTS: false,
  AUDIO_ONLY_RECONNECT_DELAY_MS: 8000,
  AUDIO_ONLY_RECONNECT_MAX_ATTEMPTS: 2,
  // A failed upgrade is retried with an increasing wait: 90 s, 3 min, 10 min.
  UPGRADE_FAILURE_BACKOFF_MS: [90000, 180000, 600000],
  // A switch that has not painted in this long is treated as stalled. The first
  // stall reconnects the SAME rung (what a manual switch does); only a second
  // stall is allowed to step down. Stepping down on the first stall used to
  // cascade 720p -> 360p -> audio-only on a link that could still play 720p.
  SWITCH_START_TIMEOUT_MS: 15000,
  // After a stall, if the connection is already delivering media, the player is
  // not painting because playback did not start (paused element, blocked
  // autoplay, stalled decoder). Resume it and wait this long before blaming the
  // rung.
  SWITCH_PLAY_RETRY_GRACE_MS: 10000,
  HEVC_BACKOFF_MS: 300000,
  NETWORK_ERROR_GRACE_MS: 60000,
  STALL_THRESHOLD_MS: 5000,
  // The SDK reports 1009/1010 only while it can compute a frame rate; with an
  // empty upstream it usually just stops delivering data and the element keeps
  // its last frame. `webrtcstats` still arrives with bitrate 0, so a frozen
  // cumulative video counter is the same heavy lag as a buffer stall. Requiring
  // fresh stats keeps a throttled/background tab or a dead stats channel from
  // being mistaken for a stalled stream.
  MEDIA_STALL_STATS_FRESH_MS: 10000,
  // Low battery and suspended-page handling. No browser exposes the OS
  // power-saving flag (Safari has no Battery Status API at all): the battery
  // level is only readable where the API exists, and everywhere else a page
  // that is suspended and resumed is the observable low-power signal.
  BATTERY_LOW_LEVEL: 0.2,
  // Auto upgrades stop at 720p while the device reports a low, discharging
  // battery: 1080p/1440p decode is the expensive part of playback.
  LOW_POWER_MAX_QUALITY: 'standard',
  // A missing visibility event is caught by the monitor loop, but the interval
  // itself is throttled too, so the gap has to be wider than a couple of ticks.
  PAGE_SUSPEND_GAP_MS: 6000,
  // Short tab switches are not a suspension; below this the page is left alone.
  RESUME_MIN_HIDDEN_MS: 3000,
  RESUME_CHECK_DELAY_MS: 1500,
  RESUME_MEDIA_GRACE_MS: 4000,
  RESUME_MIN_PLAYBACK_FPS: 10,
  // Must cover RESUME_CHECK_DELAY_MS + RESUME_MEDIA_GRACE_MS: the freeze detector
  // must not turn a just-resumed player into a 360p drop before it is checked.
  RESUME_STALL_GRACE_MS: 8000,
  RESUME_REBUILD_COOLDOWN_MS: 15000,
  // A pause is only the viewer's when it follows a real input gesture; a
  // programmatic/autoplay/suspension pause must still be resumed on return.
  USER_PAUSE_INPUT_WINDOW_MS: 5000,
  IOS_VIDEO_PAUSE_GESTURE_MS: 700,
  IOS_VIDEO_RESUME_GESTURE_THROTTLE_MS: 300,
  IOS_VIDEO_RESUME_DELAYS_MS: [300, 1000, 2500, 5000],
  AUTOPLAY_RESUME_DELAYS_MS: [300, 1000, 2500, 5000],
  DEFAULT_FALLBACK_STREAM: 'demo1-fwh_audio'
};

const QUALITY_ORDER = ['bottom', 'economic', 'standard', 'high', 'original'];

// Emergency video downgrades land here:
// 360p, the rung a viewer would pick to get the picture back. 360p itself still
// steps down to audio-only; a video rung never jumps straight to audio.
const SAFE_DOWNGRADE_QUALITY = 'economic';

console.log(`[ABR] script loaded: ${CONFIG.SCRIPT_VERSION}`);

let currentSiteName = 'demo1-fwv';
let STREAM_LADDER = [];

const STREAM_PROFILE_TEMPLATE = [
    { level: 0, key: 'bottom',   bitrate: 128,  codec: 'opus' },
    { level: 1, key: 'economic', bitrate: 400,  codec: 'h264' },
    { level: 2, key: 'standard', bitrate: 1000, codec: 'h264' },
    { level: 3, key: 'high',     bitrate: 2000, codec: 'h264' },
    { level: 4, key: 'original', bitrate: 4000, codec: 'h264' }
];

function defaultStreamName(siteName, key) {
    switch (key) {
        case 'original': return siteName;
        case 'high': return `${siteName}_high`;
        case 'standard': return `${siteName}_standard`;
        case 'economic': return `${siteName}_economic`;
        case 'bottom': return `${siteName}_audio`;
        default: return siteName;
    }
}

function buildStreamLadder(siteName, streamNames) {
    const names = streamNames || null;
    return STREAM_PROFILE_TEMPLATE
        .filter(profile => !names || Object.prototype.hasOwnProperty.call(names, profile.key))
        .map(profile => Object.assign({}, profile, {
            name: ((names && names[profile.key]) || defaultStreamName(siteName, profile.key)).trim(),
            online: true
        }));
}

STREAM_LADDER = buildStreamLadder(currentSiteName);

function setSiteName(siteName) {
    siteName = (siteName || '').trim();
    if (!siteName) return;
    currentSiteName = siteName;
    STREAM_LADDER = buildStreamLadder(siteName);
    CONFIG.DEFAULT_FALLBACK_STREAM = `${siteName}_audio`;
}

function setStreamLadder(siteName, streamNames) {
    siteName = (siteName || '').trim();
    if (!siteName) return;
    currentSiteName = siteName;
    STREAM_LADDER = buildStreamLadder(siteName, streamNames);
    const bottom = STREAM_LADDER.find(s => s.key === 'bottom');
    CONFIG.DEFAULT_FALLBACK_STREAM = bottom ? bottom.name : `${siteName}_audio`;
}

function getAudioOnlyPlaybackStreamName(logicalStreamName) {
    // Audio-only plays the audio track of the 720P (standard) stream: the video
    // track stays disabled via receiveVideo=false. Fall back to the next best
    // configured stream only when 720P is unavailable.
    const standard = getPreferredStreamForQuality('standard');
    if (standard) return standard;
    const fallback = getPreferredStreamForQuality('original')
        || getPreferredStreamForQuality('high')
        || getPreferredStreamForQuality('economic');
    return fallback || logicalStreamName;
}

function getPlaybackStreamForRequest(streamName) {
    return isAudioOnlyStream(streamName, '') ? getAudioOnlyPlaybackStreamName(streamName) : streamName;
}

let tcplayer = null;
let autoSelectActive = false;
let currentWebrtcUrl = null;
let monitorTimer = null;
const PLAY_DURATION_REPORT_MS = 6000;
let playDurationReport = null;
let startPlayTime = 0;
let startPlayTimeLast = -1;
let playerMuted = getCookie('phil_player_muted') === '1';
let playerVolumePercent = Number(getCookie('phil_player_volume') ?? 100);
if (!Number.isFinite(playerVolumePercent) || playerVolumePercent < 0 || playerVolumePercent > 100) playerVolumePercent = 100;
playerVolumePercent = Math.round(playerVolumePercent);
let lastNonZeroVolumePercent = playerVolumePercent || 100;
if (playerVolumePercent === 0) playerMuted = true;
let lastAudioDebugLogTime = 0;
let audioOnlyReconnectTimer = null;
let audioOnlyReconnectAttempts = 0;
let switchWatchdogTimer = null;
// Incremented every time a player is attached. An async switch captures this
// before awaiting the level URL; if another player appears meanwhile (a manual
// quality pick, a site change, or a newer ABR switch), the stale switch aborts
// instead of attaching over the newer one.
let playerGeneration = 0;
let localAudioOnlyMode = false;
let localAudioOnlySourceStream = null;
let resolutionMonitorEl = null;
let resolutionMonitorHandler = null;
let lastVideoResolution = '';
let powerMonitorReady = false;
let resumeCheckTimer = null;
let resumeVerifyTimer = null;

const ABRState = {
  currentStream: null,
  isSwitching: false,
  lastAbrLogTime: 0,
  lastNetworkIssueLogTime: 0,
  lastNetworkIssueTime: 0,
  lastStallTime: 0,
  lastErrorTime: 0,
  lastErrorCode: null,
  lastUpgradeFromStream: null,
  upgradeBackoffUntil: 0,
  upgradeFailureCount: 0,
  lastSwitchType: null,
  // Stall bookkeeping for the switch that is currently in flight: the first
  // stall on a rung may reconnect it once, the second leaves it to the player
  // (manual behaviour) instead of walking the ladder further down.
  switchStallTarget: null,
  switchStallCount: 0,
  // True once the rung entered by the last ABR switch reports `playing`. A
  // fatal error before that first frame is treated like a failed manual pick:
  // retry the same rung once instead of dropping a level. `errorRetriedStream`
  // remembers which rung already used its retry.
  currentStreamHasPlayed: true,
  errorRetriedStream: null,
  hevcBackoffUntil: 0,
  // Low battery / page lifecycle. `batteryLevel` is a 0..1 fraction when the
  // Battery Status API exists (not on Safari); `userPaused` keeps a viewer's
  // own pause from being "recovered" on resume.
  lowPowerMode: false,
  batteryLevel: null,
  batteryCharging: null,
  userPaused: false,
  lastUserInputAt: 0,
  pageHiddenAt: 0,
  lastResumeHandledAt: 0,
  lastMonitorTickAt: 0,
  resumeSeq: 0,
  resumeGraceUntil: 0,
  startupObservationUntil: 0,
  resumeRebuildAt: 0
};

function getStreamProfile(streamName) {
  if (!streamName) return STREAM_LADDER[0]; 
  return STREAM_LADDER.find(s => s.name === streamName);
}

function getCurrentStreamIndex() {
    return STREAM_LADDER.findIndex(s => s.name === ABRState.currentStream);
}

function getQualityKey(profileOrKey) {
    const key = typeof profileOrKey === 'string' ? profileOrKey : profileOrKey && profileOrKey.key;
    return key === 'standard_hevc' ? 'standard' : key;
}

// Fallback for a source that is not one of the configured ladder names (a
// manual URL): the stream suffix still names the rung.
function getStreamNameQualityKey(streamName) {
    const name = String(streamName || '');
    if (/_audio$/i.test(name)) return 'bottom';
    if (/_economic$/i.test(name)) return 'economic';
    if (/_standard(?:_hevc)?$/i.test(name)) return 'standard';
    if (/_high$/i.test(name)) return 'high';
    return '';
}

function getQualityRank(profileOrKey) {
    return QUALITY_ORDER.indexOf(getQualityKey(profileOrKey));
}

function getPreferredStreamForQuality(qualityKey, options = {}) {
    if (qualityKey === 'standard') {
        const h264 = STREAM_LADDER.find(s => s.key === 'standard' && s.online);
        if (h264) return h264.name;
    }

    const stream = STREAM_LADDER.find(s => getQualityKey(s) === qualityKey && s.online);
    return stream ? stream.name : null;
}

function getPreviousQualityStreamName(profileOrIndex) {
    const profile = typeof profileOrIndex === 'number' ? STREAM_LADDER[profileOrIndex] : profileOrIndex;
    const rank = getQualityRank(profile);
    for (let i = rank - 1; i >= 0; i--) {
        const quality = QUALITY_ORDER[i];
        const stream = getPreferredStreamForQuality(quality);
        if (stream && (quality === 'bottom' || !isCurrentVideoSource(window.__abrLevelUrls?.[quality]))) return stream;
    }
    return CONFIG.DEFAULT_FALLBACK_STREAM;
}

// An emergency goes straight to 360p to get the picture back in one switch.
// From 360p, audio-only is the fallback. If 360p is unavailable, prefer a
// lower video rung when one exists.
function getDowngradeTargetStreamName(profileOrIndex) {
    const profile = typeof profileOrIndex === 'number' ? STREAM_LADDER[profileOrIndex] : profileOrIndex;
    const rank = getQualityRank(profile);
    if (rank <= 0) return null;
    const safeRank = getQualityRank({ key: SAFE_DOWNGRADE_QUALITY });
    if (rank <= safeRank) {
        return getPreferredStreamForQuality(QUALITY_ORDER[0]) || CONFIG.DEFAULT_FALLBACK_STREAM;
    }
    const safeStream = getPreferredStreamForQuality(SAFE_DOWNGRADE_QUALITY);
    if (safeStream) return safeStream;
    for (let i = rank - 1; i > safeRank; i--) {
        const stream = getPreferredStreamForQuality(QUALITY_ORDER[i]);
        if (stream) return stream;
    }
    return null;
}

// Heavy lag (a buffer stall past STALL_THRESHOLD_MS, a stream that stopped
// delivering video, or a switch that never delivered media) lands on the same
// safe rung as a judged downgrade, so there is only one landing rule to reason
// about. 360p itself still steps down to audio-only.
function getStallDowngradeTarget(profileOrIndex) {
    const target = (profileOrIndex === undefined || profileOrIndex === null)
        ? getCurrentStreamIndex()
        : profileOrIndex;
    return getDowngradeTargetStreamName(target);
}

function isCurrentVideoSource(url) {
    if (!url || !currentWebrtcUrl || isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl)) return false;
    try {
        const candidate = new URL(url);
        const current = new URL(currentWebrtcUrl);
        for (const address of [candidate, current]) {
            address.searchParams.delete('txSecret');
            address.searchParams.delete('txTime');
            address.searchParams.sort();
            address.hash = '';
        }
        return candidate.href === current.href;
    } catch {
        return url === currentWebrtcUrl;
    }
}

function getNextQualityStreamName(profileOrIndex, options = {}) {
    const profile = typeof profileOrIndex === 'number' ? STREAM_LADDER[profileOrIndex] : profileOrIndex;
    const rank = getQualityRank(profile);
    for (let i = rank + 1; i < QUALITY_ORDER.length; i++) {
        const quality = QUALITY_ORDER[i];
        const stream = getPreferredStreamForQuality(quality, options);
        if (stream && !isCurrentVideoSource(window.__abrLevelUrls?.[quality])) return stream;
    }
    return null;
}

function getPreferredStandardProfile(options = {}) {
    return STREAM_LADDER.find(s => s.key === 'standard');
}

function preferHevcForStandardStream(streamName) {
    return streamName;
}

function isHevcBackoffActive() {
    const active = Date.now() < ABRState.hevcBackoffUntil;
    if (active) {
        logAbrProgress(`[ABR] HEVC standard is in backoff until ${new Date(ABRState.hevcBackoffUntil).toISOString()}`);
    }
    return active;
}

function markNetworkIssue(reason) {
    ABRState.lastNetworkIssueTime = Date.now();
    const now = Date.now();
    if (now - ABRState.lastNetworkIssueLogTime >= CONFIG.ABR_LOG_INTERVAL_MS) {
        ABRState.lastNetworkIssueLogTime = now;
        console.warn(`[ABR] Network issue suspected: ${reason}`);
    }
}

function isNetworkSuspectForHevcFailure() {
    const now = Date.now();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    if (ABRState.lastNetworkIssueTime && now - ABRState.lastNetworkIssueTime < CONFIG.NETWORK_ERROR_GRACE_MS) return true;
    if (ABRState.lastStallTime && now - ABRState.lastStallTime < CONFIG.NETWORK_ERROR_GRACE_MS) return true;
    return false;
}

function fallbackHevcToH264(reason) {
    const profile = getStreamProfile(ABRState.currentStream);
    if (!profile || profile.key !== 'standard_hevc') return false;

    const h264Standard = STREAM_LADDER.find(s => s.key === 'standard');
    if (!h264Standard) return false;

    if (isNetworkSuspectForHevcFailure()) {
        console.warn(`[ABR] HEVC error treated as network issue; no HEVC backoff. Reason: ${reason}`);
        return false;
    }

    ABRState.hevcBackoffUntil = Date.now() + CONFIG.HEVC_BACKOFF_MS;
    console.warn(`[ABR] HEVC fallback to H264 standard. Reason: ${reason}. ${ABRState.currentStream} -> ${h264Standard.name}`);
    ABRState.isSwitching = true;
    safeSwitchToStream(h264Standard.name, 'hevc_fallback');
    return true;
}

function downgradeHevcForNetworkIssue(reason) {
    const profile = getStreamProfile(ABRState.currentStream);
    if (!profile || profile.key !== 'standard_hevc' || !isNetworkSuspectForHevcFailure()) return false;

    const currentIndex = getCurrentStreamIndex();
    const targetStream = getPreviousQualityStreamName(currentIndex);
    console.warn(`[ABR] HEVC error treated as network issue; no HEVC backoff. Reason: ${reason}. ${ABRState.currentStream} -> ${targetStream}`);
    ABRState.isSwitching = true;
    safeSwitchToStream(targetStream, 'downgrade');
    return true;
}

function fallbackUnderscoreToLegacy(reason) {
    const current = ABRState.currentStream || '';
    if (!current.includes('_') || typeof legacyStreamName !== 'function') return false;

    const legacy = legacyStreamName(current);
    if (!legacy || legacy === current) return false;

    if (typeof applyLegacyStreamNameMode === 'function') {
        applyLegacyStreamNameMode();
    } else {
        window.__useLegacyStreamNames = true;
    }
    console.warn(`[ABR] Legacy stream-name fallback. Reason: ${reason}. ${current} -> ${legacy}`);
    ABRState.isSwitching = true;
    safeSwitchToStream(legacy, 'legacy_fallback');
    return true;
}

function shouldRollbackUpgrade() {
    return Boolean(ABRState.lastUpgradeFromStream);
}

// A rung that just died (player error, failed switch, rollback) is not a place
// to return to a few seconds later. Each consecutive failure waits longer, so a
// link hovering around a rung boundary settles on the lower rung instead of
// flip-flopping audio <-> video.
function markUpgradeFailure(reason) {
    const steps = CONFIG.UPGRADE_FAILURE_BACKOFF_MS;
    ABRState.upgradeFailureCount = Math.min(ABRState.upgradeFailureCount + 1, steps.length);
    const delay = steps[ABRState.upgradeFailureCount - 1] || steps[steps.length - 1];
    const until = Date.now() + delay;
    ABRState.upgradeBackoffUntil = Math.max(ABRState.upgradeBackoffUntil, until);
    console.warn(`[ABR] Automatic upgrades paused for ${Math.round(delay / 1000)}s after failure #${ABRState.upgradeFailureCount} (${reason}).`);
}

function resetUpgradeFailureState() {
    ABRState.upgradeFailureCount = 0;
    ABRState.upgradeBackoffUntil = 0;
}

function isAudioOnlyStream(streamName, source) {
    const profile = getStreamProfile(streamName);
    if (profile && profile.key === 'bottom') return true;
    const value = `${streamName || ''} ${source || ''}`.toLowerCase();
    return value.includes('_audio') || value.includes('audio');
}

function shouldStoreFallbackSnapshot(streamName) {
    const profile = getStreamProfile(streamName);
    const quality = getQualityKey(profile);
    return quality === 'high' || quality === 'standard';
}

function describePlaybackStream(width, height) {
    const profile = getStreamProfile(ABRState.currentStream) || {};
    const codec = (profile.codec || (isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl) ? 'opus' : 'unknown')).toUpperCase();
    const quality = getQualityKey(profile) || 'unknown';
    const level = getQualityRank(profile);
    const audioOnly = isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl);
    const resolution = !audioOnly && width > 0 && height > 0 ? `${width}x${height}` : 'audio-only';
    return {
        stream: ABRState.currentStream || 'unknown',
        quality,
        level: level >= 0 ? level : 'unknown',
        codec,
        resolution,
        source: localAudioOnlySourceStream || getBareStreamNameFromUrl(currentWebrtcUrl) || ABRState.currentStream || 'unknown'
    };
}

function setVideoPlaybackVisible(visible) {
    const el = document.getElementById('tx-player');
    if (!el) return;
    el.style.display = visible ? '' : 'none';
    const presentation = window.WebRtcPresentation;
    if (!presentation || !tcplayer || tcplayer.__abrTencentVideoOnlyTest) return;
    const video = el.tagName === 'VIDEO' ? el : el.querySelector('video');
    if (visible) presentation.attach(video, { onCanvasUnavailable: onCanvasFallbackUnavailable });
    else if (video) presentation.detach(video);
}

function setLocalVideoTracksEnabled(enabled) {
    const el = document.getElementById('tx-player');
    if (!el || !el.srcObject || typeof el.srcObject.getVideoTracks !== 'function') return;
    try {
        el.srcObject.getVideoTracks().forEach(track => {
            track.enabled = !!enabled;
        });
    } catch (e) {}
}

function enterLocalAudioOnlyMode(audioStreamName, reason) {
    if (!tcplayer || isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl)) {
        return false;
    }

    localAudioOnlyMode = true;
    localAudioOnlySourceStream = ABRState.currentStream;
    clearAudioOnlyReconnectTimer();
    audioOnlyReconnectAttempts = 0;

    // Audio-only intentionally keeps the last frame as its poster.
    freezeLastFrame({ permanent: true });
    setLocalVideoTracksEnabled(false);
    setVideoPlaybackVisible(false);
    if (typeof renderAudioFallbackSnapshot === 'function') {
        renderAudioFallbackSnapshot(audioStreamName);
    }

    console.warn(`[ABR] Enter local audio-only mode. Reason: ${reason}. logical=${audioStreamName}, keptSource=${localAudioOnlySourceStream}`);
    ABRState.currentStream = audioStreamName;
    resetTencentMediaQuality(tcplayer);
    setCookie('phil_stream_choice', audioStreamName, 1);
    ABRState.isSwitching = false;
    return true;
}

function exitLocalAudioOnlyMode() {
    if (!localAudioOnlyMode) return;
    console.log(`[ABR] Exit local audio-only mode. previousSource=${localAudioOnlySourceStream || '-'}`);
    localAudioOnlyMode = false;
    localAudioOnlySourceStream = null;
    setLocalVideoTracksEnabled(true);
    setVideoPlaybackVisible(true);
}

function isFatalPlayerError(errCode) {
    return [14, 1001, 1002, -2001, -2004, -2005].includes(Number(errCode));
}

// play() returns a promise that rejects whenever the player is paused or
// reloaded before it resolves. Rapid quality switches destroy/recreate the
// player, so these rejections are expected and not playback failures.
function isExpectedPlayRejection(err) {
    const name = String(err && err.name || '').toLowerCase();
    const message = String(err && err.message || '').toLowerCase();
    return name === 'aborterror'
        || message.includes('interrupted by a new load request')
        || message.includes('interrupted by a call to pause');
}

function getTencentAutoplayVideoElement() {
    if (typeof getActiveVideoElement === 'function') {
        try {
            const active = getActiveVideoElement();
            if (active) return active;
        } catch (error) {}
    }
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return null;
    const el = document.getElementById('tx-player');
    if (!el) return null;
    if (el.tagName === 'VIDEO') return el;
    return typeof el.querySelector === 'function' ? el.querySelector('video') : null;
}

function hideAutoplayBlockedPrompt() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const prompt = document.getElementById('autoplay-blocked');
    if (!prompt) return;
    prompt.hidden = true;
    const button = typeof prompt.querySelector === 'function' ? prompt.querySelector('button') : null;
    if (button) button.onclick = null;
}

function showAutoplayBlockedPrompt(player) {
    if (tcplayer !== player) return;
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const prompt = document.getElementById('autoplay-blocked');
    if (!prompt) return;
    const button = typeof prompt.querySelector === 'function' ? prompt.querySelector('button') : null;
    if (button) {
        button.onclick = function (event) {
            if (event && typeof event.preventDefault === 'function') event.preventDefault();
            if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
            if (tcplayer !== player) return;
            retryAutoplayBlockedPlayback(player, true);
        };
    }
    prompt.hidden = false;
}

function onCanvasFallbackUnavailable(error) {
    const player = tcplayer;
    if (!player || !player.__abrAutoplayCanvasFallback) return;
    player.__abrAutoplayCanvasFallback = false;
    console.warn('[Player] Canvas fallback failed; waiting for a tap:', error);
    if (player.__abrAutoplayBlocked) showAutoplayBlockedPrompt(player);
}

function activateAutoplayCanvasFallback(player) {
    if (!player || player !== tcplayer) return false;
    if (player.__abrAutoplayCanvasFallback) return true;
    const video = getTencentAutoplayVideoElement();
    const presentation = window.WebRtcPresentation;
    if (!video || !presentation || typeof presentation.forceCanvas !== 'function') return false;
    const attachOptions = { onCanvasUnavailable: onCanvasFallbackUnavailable };
    if (typeof presentation.attach === 'function') {
        presentation.attach(video, attachOptions);
    }
    let forced = false;
    try {
        forced = !!presentation.forceCanvas(video, attachOptions);
    } catch (error) {
        forced = false;
    }
    if (!forced) {
        try { if (typeof presentation.releaseCanvas === 'function') presentation.releaseCanvas(video); } catch (error) {}
        return false;
    }
    player.__abrAutoplayCanvasFallback = true;
    const recovery = player.__abrAutoplayResume;
    if (recovery) {
        if (recovery.timer !== null && recovery.timer !== undefined) clearTimeout(recovery.timer);
        recovery.timer = null;
        recovery.attempt = 0;
    }
    hideAutoplayBlockedPrompt();
    console.log('[Player] Autoplay blocked; rendering video on canvas until a tap.');
    return true;
}

function handleAutoplayBlockedFailure(player, error) {
    if (!player || player !== tcplayer || !player.__abrAutoplayBlocked) return;
    if (activateAutoplayCanvasFallback(player)) return;
    console.warn('[Player] Canvas fallback unavailable; waiting for a tap:', error || '');
    showAutoplayBlockedPrompt(player);
    scheduleAutoplayBlockedRetry(player);
}

function cancelAutoplayBlockedRecovery(player) {
    const recovery = player?.__abrAutoplayResume;
    if (!recovery) return;
    if (recovery.timer !== null && recovery.timer !== undefined) clearTimeout(recovery.timer);
    player.__abrAutoplayResume = null;
}

function clearAutoplayBlockedState(player) {
    if (!player) return;
    player.__abrAutoplayBlocked = false;
    player.__abrAutoplayCanvasFallback = false;
    const video = getTencentAutoplayVideoElement();
    if (video && typeof window !== 'undefined') {
        try {
            if (window.WebRtcPresentation?.releaseCanvas) window.WebRtcPresentation.releaseCanvas(video);
        } catch (error) {}
    }
    hideAutoplayBlockedPrompt();
    cancelAutoplayBlockedRecovery(player);
}

function scheduleAutoplayBlockedRetry(player) {
    if (!player || player !== tcplayer || !player.__abrAutoplayBlocked) return;
    if (player.__abrAutoplayCanvasFallback) return;
    const recovery = player.__abrAutoplayResume ??= { attempt: 0, timer: null };
    if (recovery.timer !== null) return;
    const delay = CONFIG.AUTOPLAY_RESUME_DELAYS_MS[recovery.attempt++];
    if (delay === undefined) {
        console.warn('[Player] Autoplay still blocked; playback will resume on the next gesture.');
        return;
    }
    recovery.timer = setTimeout(function () {
        recovery.timer = null;
        if (player !== tcplayer || !player.__abrAutoplayBlocked) return;
        retryAutoplayBlockedPlayback(player);
    }, delay);
}

function retryAutoplayBlockedPlayback(player, fromGesture = false) {
    if (!player || player !== tcplayer || !player.__abrAutoplayBlocked) return false;
    if (ABRState.isSwitching || ABRState.userPaused) return false;
    const recovery = player.__abrAutoplayResume ??= { attempt: 0, timer: null };
    if (fromGesture) {
        const now = Date.now();
        if (recovery.lastGestureAt !== undefined &&
            now - recovery.lastGestureAt < CONFIG.IOS_VIDEO_RESUME_GESTURE_THROTTLE_MS) return false;
        recovery.lastGestureAt = now;
        if (recovery.timer !== null) {
            clearTimeout(recovery.timer);
            recovery.timer = null;
        }
        recovery.attempt = 0;
    }
    let pending;
    try {
        pending = player.play && player.play();
    } catch (error) {
        pending = Promise.reject(error);
    }
    const retry = (error) => {
        if (player !== tcplayer || player.__abrAutoplayResume !== recovery) return;
        handleAutoplayBlockedFailure(player, error);
    };
    if (!pending || typeof pending.then !== 'function') {
        retry();
        return true;
    }
    Promise.resolve(pending).then(function () {
        if (player !== tcplayer || player.__abrAutoplayResume !== recovery) return;
        if (typeof player.paused !== 'function' || !player.paused()) {
            clearAutoplayBlockedState(player);
            return;
        }
        retry();
    }, retry);
    return true;
}

// Autoplay blocks prefer canvas rendering (MediaStreamTrackProcessor) so the
// muted video keeps playing without timer-generated retries. Only when canvas
// rendering is unavailable does the player fall back to the Tap to play prompt.
function handleAutoplayBlocked(player, options = {}) {
    if (tcplayer !== player || player.__abrAutoplayBlocked) return;
    if (ABRState.currentStreamHasPlayed) return;
    player.__abrAutoplayBlocked = true;
    player.__abrAutoplayCanvasFallback = false;
    clearSwitchWatchdog();
    ABRState.isSwitching = false;
    console.warn('[Player] Autoplay blocked; resuming automatically.');
    if (!playerMuted) {
        console.warn('[Player] Autoplay blocked; retrying muted.');
        setPlayerMuted(true);
    }
    if (options.retry === false) handleAutoplayBlockedFailure(player);
    else retryAutoplayBlockedPlayback(player);
    if (typeof notifyAutoplayBlocked === 'function') {
        notifyAutoplayBlocked({ stream: ABRState.currentStream || '' });
    }
}

function handlePlayRejection(player, err, context) {
    if (tcplayer !== player || isExpectedPlayRejection(err)) return;
    const name = String(err && err.name || '').toLowerCase();
    const message = String(err && err.message || err || '');
    const blocked = name === 'notallowederror'
        || /didn't interact|user gesture|autoplay.*(block|prevent)/i.test(message);
    if (blocked && !playerMuted) {
        console.warn(`[PlayerAudio] ${context} blocked by autoplay policy; retrying muted.`);
        setPlayerMuted(true);
        try {
            const retry = player.play && player.play();
            if (retry && typeof retry.catch === 'function') {
                retry.catch(retryError => handlePlayRejection(player, retryError, 'muted play retry'));
            }
        } catch (retryError) {
            handlePlayRejection(player, retryError, 'muted play retry');
        }
        return;
    }
    if (blocked) {
        handleAutoplayBlocked(player, { retry: false });
        return;
    }
    console.warn(`[PlayerAudio] ${context} rejected: ${message}`);
}

function cleanupPlayerDom() {
    const container = document.getElementById('local-video');
    if (!container) return;

    container.querySelectorAll(
        '#tx-player, .video-js, .vjs-error-display, .vjs-modal-dialog, video'
    ).forEach(el => {
        if (!el.classList || !el.classList.contains('stat-info')) {
            el.remove();
        }
    });
    // A pinned frame is the cover for an in-flight quality switch: it has to
    // survive the old <video> being torn down. attachPlayer() re-parents it.
    if (typeof isFrameFrozen === 'function' && isFrameFrozen()) return;
    const canvas = document.getElementById('snapshot-canvas');
    if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
}

// Log video resolution changes (ABR switches recreate the player, so the new
// stream usually shows up as the initial size of a fresh <video> element).
function detachResolutionMonitor() {
  if (!resolutionMonitorEl || !resolutionMonitorHandler) return;
  try {
    resolutionMonitorEl.removeEventListener('resize', resolutionMonitorHandler);
    resolutionMonitorEl.removeEventListener('loadedmetadata', resolutionMonitorHandler);
    resolutionMonitorEl.removeEventListener('playing', resolutionMonitorHandler);
  } catch (e) {}
  resolutionMonitorEl = null;
  resolutionMonitorHandler = null;
}

function attachResolutionMonitor() {
  detachResolutionMonitor();
  lastVideoResolution = '';
  const videoEl = document.getElementById('tx-player');
  if (!videoEl) return;

  const check = function () {
    const width = videoEl.videoWidth || 0;
    const height = videoEl.videoHeight || 0;
    if (width <= 0 || height <= 0) return;
    const resolution = `${width}x${height}`;
    if (resolution === lastVideoResolution) return;
    lastVideoResolution = resolution;
    console.log(`[Video] Resolution Changed: ${resolution}`);
  };

  resolutionMonitorEl = videoEl;
  resolutionMonitorHandler = check;
  videoEl.addEventListener('resize', check);
  videoEl.addEventListener('loadedmetadata', check);
  videoEl.addEventListener('playing', check);
  check();
}

function clearPlayerErrorState() {
    try {
        if (tcplayer && typeof tcplayer.error === 'function') {
            tcplayer.error(null);
        }
    } catch (e) {}

    document.querySelectorAll('.vjs-error, .vjs-error-display, .vjs-modal-dialog')
        .forEach(el => {
            if (el.classList) el.classList.remove('vjs-error');
            if (el.classList && (el.classList.contains('vjs-error-display') || el.classList.contains('vjs-modal-dialog'))) {
                el.remove();
            }
        });
}

function clearAudioOnlyReconnectTimer() {
    if (audioOnlyReconnectTimer) {
        clearTimeout(audioOnlyReconnectTimer);
        audioOnlyReconnectTimer = null;
    }
}

// Evidence that the new player's WebRTC connection is alive: stats arrived for
// this instance, or the element already holds a decoded frame. A switch that is
// alive but not painting must not be "fixed" by changing rungs.
function playerHasMedia(player) {
    if (!player) return false;
    if (player.__abrMediaSeen) return true;
    try {
        if (typeof player.readyState === 'function' && player.readyState() >= 2) return true;
        if (typeof player.videoWidth === 'function' && player.videoWidth() > 0) return true;
    } catch (e) {}
    return false;
}

// A handshake that is still progressing is slow, not dead. Metadata or buffered
// data means bytes are flowing, so the switch deserves more time before it is
// blamed. This is what tells a 20 s weak-link attach apart from a dead one.
function playerHasProgress(player) {
    if (!player) return false;
    if (playerHasMedia(player)) return true;
    try {
        if (typeof player.readyState === 'function' && player.readyState() >= 1) return true;
        if (typeof player.buffered === 'function') {
            const buffered = player.buffered();
            if (buffered && buffered.length > 0) return true;
        }
    } catch (e) {}
    return false;
}

// The SDK reports 1009/1010 (player waiting) only while it can compute a frame
// rate. With an empty upstream it usually just stops delivering data and the
// element keeps its last frame, so no buffer stall is ever reported. Stats do
// keep arriving with bitrate 0, so a cumulative video counter that has not moved
// for STALL_THRESHOLD_MS is the same heavy lag. Only the counters count: a stale
// `bitrate` keeps repeating while nothing is being received.
function recordVideoProgress(player, video) {
    if (!player || !video) return;
    if (Number.isFinite(video.framesDecoded)) player.__abrDecodedVideoFrames = video.framesDecoded;
    // `webrtcstats.video` always carries the cumulative frame counters; some
    // builds also carry bytesReceived.
    const frames = Number.isFinite(Number(video.framesReceived))
        ? Number(video.framesReceived)
        : (Number.isFinite(Number(video.framesDecoded)) ? Number(video.framesDecoded) : NaN);
    const bytes = video.bytesReceived === undefined || video.bytesReceived === null
        ? NaN
        : Number(video.bytesReceived);
    if (!Number.isFinite(frames) && !Number.isFinite(bytes)) return;
    const prevFrames = Number(player.__abrLastVideoFrames);
    const prevBytes = Number(player.__abrLastVideoBytes);
    const framesMoved = Number.isFinite(frames) && (!Number.isFinite(prevFrames) || frames > prevFrames);
    const bytesMoved = Number.isFinite(bytes) && (!Number.isFinite(prevBytes) || bytes > prevBytes);
    const now = Date.now();
    if (!framesMoved && !bytesMoved) {
        if (player.__abrLastVideoAt && canReportTencentStall(player)) {
            player.__abrVideoStallSince ||= player.__abrLastVideoAt;
        }
        return;
    }
    if (player.__abrVideoStallSince && !player.__abrBufferingSince) {
        reportTencentStall(player, now - player.__abrVideoStallSince);
        player.__abrStallReported = false;
    }
    player.__abrVideoStallSince = 0;
    if (player.__abrResumeRecoveryPending) {
        player.__abrResumeRecoveryPending = false;
        player.__abrMediaStallHandled = false;
        resetTencentStall(player);
    }
    if (Number.isFinite(frames)) player.__abrLastVideoFrames = frames;
    if (Number.isFinite(bytes)) player.__abrLastVideoBytes = bytes;
    player.__abrLastVideoAt = now;
}

function mediaStallMs(player) {
    const last = player && Number(player.__abrLastVideoAt);
    if (!last) return 0;
    return Date.now() - last;
}

function canReportTencentStall(player) {
    return ABRState.currentStreamHasPlayed && !ABRState.userPaused && !player.__abrAutoplayBlocked &&
        isPageVisible() && Date.now() >= (ABRState.resumeGraceUntil || 0);
}

function reportTencentStall(player, duration) {
    if (duration < PLAYBACK_LAG_REPORT_MS || player.__abrStallReported || !canReportTencentStall(player)) return;
    player.__abrStallReported = true;
    if (typeof onTencentPlaybackStall === 'function') onTencentPlaybackStall(player);
    ApiPostPlayLag(currentWebrtcUrl, duration);
}

function resetTencentStall(player) {
    if (!player) return;
    player.__abrBufferingSince = 0;
    player.__abrVideoStallSince = 0;
    player.__abrStallReported = false;
}

function beginTencentBuffering(player) {
    if (canReportTencentStall(player)) player.__abrBufferingSince ||= Date.now();
}

function finishTencentBuffering(player) {
    if (!player.__abrBufferingSince) return false;
    const now = Date.now();
    const duration = now - Math.min(player.__abrBufferingSince, player.__abrVideoStallSince || Infinity);
    const downgrading = downgradeForHeavyLag(duration, 'buffering');
    reportTencentStall(player, duration);
    resetTencentStall(player);
    player.__abrLastVideoAt = now;
    return downgrading;
}

function downgradeForHeavyLag(stalledMs, detail) {
    const player = tcplayer;
    if (!autoSelectActive || ABRState.isSwitching || ABRState.userPaused) return false;
    if (!player || !ABRState.currentStreamHasPlayed || player.__abrMediaStallHandled) return false;
    if (Date.now() < ABRState.startupObservationUntil) return false;
    if (stalledMs <= CONFIG.STALL_THRESHOLD_MS) return false;
    if (isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl)) return false;
    if (!isPageVisible()) return false;
    if (ABRState.resumeGraceUntil && Date.now() < ABRState.resumeGraceUntil) return false;
    try { if (typeof player.paused === 'function' && player.paused()) return false; } catch (e) {}

    const target = getStallDowngradeTarget();
    if (!target || target === ABRState.currentStream) return false;

    player.__abrMediaStallHandled = true;
    const reason = `${stalledMs}ms ${detail}`;
    console.warn(`[Stall] Heavy lag detected: ${reason} (${ABRState.currentStream})`);
    ABRState.lastStallTime = Date.now();
    markNetworkIssue(`media stall ${stalledMs}ms`);
    reportTencentStall(player, stalledMs);
    performDowngrade(`Stall > ${CONFIG.STALL_THRESHOLD_MS}ms (${reason})`, false, target);
    return ABRState.isSwitching;
}

function maybeDowngradeForMediaStall() {
    const player = tcplayer;
    if (!player) return false;
    const now = Date.now();
    if (player.__abrResumeRecoveryPending && now < (ABRState.resumeGraceUntil || 0)) return false;
    if (player.__abrBufferingSince && downgradeForHeavyLag(now - player.__abrBufferingSince, 'buffering')) return true;
    // A hidden or suspended tab can stop emitting stats without a video stall.
    if (!player.__abrMediaSeen || !player.__abrLastStatsAt
        || now - player.__abrLastStatsAt > CONFIG.MEDIA_STALL_STATS_FRESH_MS) return false;
    return downgradeForHeavyLag(mediaStallMs(player), 'without new video data');
}

// playback was not running even though media arrived: ask the element to play
// again instead of rebuilding the player.
function forcePlayerPlayback(player) {
    try {
        const playResult = player.play && player.play();
        if (playResult && typeof playResult.catch === 'function') {
            playResult.catch(err => handlePlayRejection(player, err, 'play retry'));
        }
    } catch (e) {}
}

function isIosPlaybackDevice() {
    if (typeof navigator === 'undefined') return false;
    return /iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function cancelIosVideoResume(player) {
    const recovery = player?.__abrIosVideoResume;
    if (!recovery) return;
    clearTimeout(recovery.timer);
    player.__abrIosVideoResume = null;
}

function resumeIosVideo(player, fromGesture = false) {
    if (!player || player !== tcplayer || !isIosPlaybackDevice() || !isPageVisible() ||
        !ABRState.currentStreamHasPlayed || ABRState.isSwitching || ABRState.userPaused ||
        player.__abrAutoplayBlocked || isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl)) return;
    const video = getActiveVideoElement();
    if (!video?.srcObject || !video.paused) return;

    const recovery = player.__abrIosVideoResume ??= { attempt: 0, timer: null };
    if (!fromGesture && (recovery.pending || recovery.timer !== null)) return;
    if (fromGesture) {
        const now = Date.now();
        if (now - recovery.lastGestureAt < CONFIG.IOS_VIDEO_RESUME_GESTURE_THROTTLE_MS) return;
        recovery.lastGestureAt = now;
        clearTimeout(recovery.timer);
        recovery.timer = null;
        recovery.attempt = 0;
    }
    if (recovery.attempt > CONFIG.IOS_VIDEO_RESUME_DELAYS_MS.length) return;
    const token = {};
    recovery.pending = token;
    const attempt = recovery.attempt++;
    let play;
    try {
        play = video.play();
    } catch (error) {
        play = Promise.reject(error);
    }
    const retry = () => {
        if (player !== tcplayer || player.__abrIosVideoResume !== recovery || recovery.pending !== token) return;
        recovery.pending = null;
        if (getActiveVideoElement() !== video || !video.paused) {
            cancelIosVideoResume(player);
            return;
        }
        const delay = CONFIG.IOS_VIDEO_RESUME_DELAYS_MS[attempt];
        if (delay === undefined) {
            console.warn('[Power] iOS video remains paused; waiting for a tap to resume.');
            return;
        }
        recovery.timer = setTimeout(() => {
            recovery.timer = null;
            resumeIosVideo(player);
        }, delay);
    };
    Promise.resolve(play).then(retry, retry);
}

/* ------------------------
   Low battery and page suspension
   ------------------------
   `visibilitychange` / `pagehide` / `pageshow` plus a monitor-loop gap are the
   only low-power signals available on iOS, where Safari suspends the page when
   the screen locks (Low Power Mode forces a 30 s auto-lock). Battery events are
   used only where the Battery Status API exists. On resume the player is not
   trusted: a paused element is resumed, and an instance whose video counters
   stop moving is rebuilt on the SAME rung (what a manual re-pick would do)
   instead of waiting for a frozen frame or a `-2004`. */
function isPageVisible() {
    try { return typeof document === 'undefined' || document.visibilityState !== 'hidden'; } catch (e) { return true; }
}

// The ceiling is an ABR policy, not a global player restriction: a manual pick
// is the viewer's choice and must survive a low battery untouched.
function enforceLowPowerQualityCap(reason) {
    if (!autoSelectActive || !ABRState.lowPowerMode) return false;
    if (ABRState.isSwitching) return false;
    const currentIndex = getCurrentStreamIndex();
    if (currentIndex < 0) return false;
    const currentRank = getQualityRank(STREAM_LADDER[currentIndex]);
    const capRank = getQualityRank(CONFIG.LOW_POWER_MAX_QUALITY);
    if (capRank < 0 || currentRank <= capRank) return false;
    const targetStream = getPreferredStreamForQuality(CONFIG.LOW_POWER_MAX_QUALITY);
    if (!targetStream || targetStream === ABRState.currentStream) return false;
    console.warn(`[ABR] LOW POWER CAP: ${ABRState.currentStream} -> ${targetStream} (${reason}).`);
    performDowngrade(`low power cap (${reason})`, false, targetStream);
    return true;
}

function setLowPowerMode(active, reason) {
    if (ABRState.lowPowerMode === active) return;
    ABRState.lowPowerMode = active;
    if (active) {
        ABRState.consecutiveHighCount = 0;
        console.warn(`[Power] Low power mode ON (${reason}); ABR mode pauses upgrades and caps playback at 720p (manual picks are not capped).`);
        enforceLowPowerQualityCap(`low power on: ${reason}`);
    } else {
        console.log(`[Power] Low power mode OFF (${reason}).`);
    }
}

function applyBatteryState(battery, reason) {
    if (!battery) return;
    const level = Number(battery.level);
    const charging = !!battery.charging;
    ABRState.batteryLevel = Number.isFinite(level) ? level : null;
    ABRState.batteryCharging = charging;
    const pct = ABRState.batteryLevel === null ? '?' : `${Math.round(ABRState.batteryLevel * 100)}%`;
    console.log(`[Power] battery level=${pct} charging=${charging ? 'yes' : 'no'} (${reason})`);
    setLowPowerMode(ABRState.batteryLevel !== null && !charging && ABRState.batteryLevel <= CONFIG.BATTERY_LOW_LEVEL,
        `battery ${pct}, charging=${charging ? 'yes' : 'no'}`);
}

function initPowerMonitor() {
    if (powerMonitorReady) return;
    powerMonitorReady = true;
    try {
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('visibilitychange', function () {
                if (document.visibilityState === 'hidden') recordPageHidden('visibilitychange');
                else handlePageResume('visibilitychange');
            });
            for (const evt of ['touchend', 'click', 'keydown']) {
                document.addEventListener(evt, function (event) {
                    if (!tcplayer) return;
                    if (tcplayer.__abrAutoplayBlocked) {
                        retryAutoplayBlockedPlayback(tcplayer, true);
                        return;
                    }
                    if (!tcplayer.__abrIosVideoResume || event.target?.closest?.('button, input, select, textarea, a, [role="button"]')) return;
                    resumeIosVideo(tcplayer, true);
                }, true);
            }
        }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('pagehide', function () { recordPageHidden('pagehide'); });
            window.addEventListener('focus', function () {
                resumeIosVideo(tcplayer);
                retryAutoplayBlockedPlayback(tcplayer);
            });
            window.addEventListener('pageshow', function (event) {
                if (event && event.persisted) handlePageResume('pageshow(persisted)');
                else if (isPageVisible()) handlePageResume('pageshow');
            });
        }
        // Distinguishes a viewer's own pause from the pause a suspended page
        // gets: only a recent pointer/key/touch input counts as intent.
        ['pointerdown', 'keydown', 'touchstart'].forEach(function (evt) {
            if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
                document.addEventListener(evt, function (event) {
                    if (isIosPlaybackDevice() && !event.target?.closest?.('video, .vjs-play-control')) return;
                    ABRState.lastUserInputAt = Date.now();
                }, { passive: true, capture: true });
            }
        });
    } catch (e) {}
    let battery = null;
    try {
        battery = typeof navigator !== 'undefined' && typeof navigator.getBattery === 'function'
            ? navigator.getBattery()
            : null;
    } catch (e) { battery = null; }
    if (battery && typeof battery.then === 'function') {
        battery.then(function (b) {
            if (!b) return;
            applyBatteryState(b, 'initial');
            ['levelchange', 'chargingchange'].forEach(function (evt) {
                try { b.addEventListener(evt, function () { applyBatteryState(b, evt); }); } catch (e) {}
            });
        }).catch(function () {});
    } else {
        console.log('[Power] Battery Status API unavailable (iOS Safari has none); page suspension is the only low-power signal.');
    }
}

function recordPageHidden(reason) {
    ABRState.pageHiddenAt = Date.now();
    cancelIosVideoResume(tcplayer);
    if (resumeCheckTimer) clearTimeout(resumeCheckTimer);
    if (resumeVerifyTimer) clearTimeout(resumeVerifyTimer);
    resumeCheckTimer = resumeVerifyTimer = null;
    resetTencentStall(tcplayer);
    if (tcplayer) {
        tcplayer.__abrLastVideoAt = 0;
        tcplayer.__abrResumeRecoveryPending = true;
        tcplayer.__abrMediaStallHandled = false;
    }
    console.log(`[Power] Page hidden (${reason}); stream=${ABRState.currentStream || '-'}, switching=${ABRState.isSwitching ? 'yes' : 'no'}.`);
}

function handlePageResume(reason, hiddenForOverride) {
    if (!isPageVisible()) return;
    resumeIosVideo(tcplayer);
    retryAutoplayBlockedPlayback(tcplayer);
    const hiddenAt = Number(ABRState.pageHiddenAt) || 0;
    const hiddenFor = Number(hiddenForOverride) || (hiddenAt ? Date.now() - hiddenAt : 0);
    if (hiddenFor < CONFIG.RESUME_MIN_HIDDEN_MS) {
        ABRState.pageHiddenAt = 0;
        return;
    }
    const now = Date.now();
    // visibilitychange and the monitor-loop gap can both observe the same
    // suspension; only handle it once.
    if (now - (Number(ABRState.lastResumeHandledAt) || 0) < 1000) return;
    ABRState.lastResumeHandledAt = now;
    ABRState.pageHiddenAt = 0;
    // The next monitor tick must not look like a second suspension.
    ABRState.lastMonitorTickAt = now;
    ABRState.resumeSeq += 1;
    ABRState.resumeGraceUntil = now + CONFIG.RESUME_STALL_GRACE_MS;
    console.log(`[Power] Page visible again after ${hiddenFor} ms (${reason}); checking playback.`);
    resetTencentMediaQuality(tcplayer);
    if (!tcplayer) return;
    resetTencentStall(tcplayer);
    tcplayer.__abrLastVideoAt = now;
    tcplayer.__abrLastStatsAt = now;
    tcplayer.__abrResumeRecoveryPending = true;
    tcplayer.__abrMediaStallHandled = false;
    tcplayer.__abrUpgradeTrialMonitorAt = 0;
    if (ABRState.isSwitching) {
        // The switch watchdog owns this attempt and already extends or rebuilds
        // it without the monitor loop; do not race it.
        return;
    }
    if (resumeCheckTimer) clearTimeout(resumeCheckTimer);
    if (resumeVerifyTimer) { clearTimeout(resumeVerifyTimer); resumeVerifyTimer = null; }
    const seq = ABRState.resumeSeq;
    resumeCheckTimer = setTimeout(function () {
        resumeCheckTimer = null;
        checkPlaybackAfterResume(seq, hiddenFor);
    }, CONFIG.RESUME_CHECK_DELAY_MS);
}

function getResumeVideoProgress(player) {
    const video = getActiveVideoElement();
    const canvasFrames = window.WebRtcPresentation?.getPresentedFrames?.(video);
    if (Number.isFinite(canvasFrames)) return { element: video, frames: canvasFrames, source: 'canvas' };
    const quality = video?.getVideoPlaybackQuality?.();
    if (Number.isFinite(quality?.totalVideoFrames) && Number.isFinite(quality?.droppedVideoFrames)) {
        return { element: video, frames: Math.max(0, quality.totalVideoFrames - quality.droppedVideoFrames), source: 'displayed' };
    }
    if (Number.isFinite(player.__abrDecodedVideoFrames)) {
        return { frames: player.__abrDecodedVideoFrames, source: 'decoded' };
    }
    return { frames: Number(player.__abrLastVideoFrames) || 0, bytes: Number(player.__abrLastVideoBytes) || 0, source: 'received' };
}

function checkPlaybackAfterResume(seq, hiddenFor) {
    if (seq !== ABRState.resumeSeq) return;
    if (!isPageVisible()) return;
    const player = tcplayer;
    if (!player) return;
    if (player.__abrAutoplayBlocked) return;
    if (ABRState.isSwitching) return;
    if (ABRState.userPaused) {
        console.log('[Power] Page resumed while the viewer had paused playback; leaving it paused.');
        return;
    }
    if (typeof player.paused === 'function' && player.paused()) {
        console.warn('[Power] Player is paused after the page resumed; resuming playback.');
        if (isIosPlaybackDevice() && !isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl)) resumeIosVideo(player);
        else forcePlayerPlayback(player);
    }
    if (isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl)) {
        // No video counters to judge; a dead audio track surfaces as a player
        // error and goes through scheduleAudioOnlyReconnect().
        return;
    }
    const snapshot = getResumeVideoProgress(player);
    const generation = playerGeneration;
    resumeVerifyTimer = setTimeout(function () {
        resumeVerifyTimer = null;
        if (generation !== playerGeneration || tcplayer !== player || seq !== ABRState.resumeSeq) return;
        if (!isPageVisible() || ABRState.isSwitching || ABRState.userPaused || player.__abrAutoplayBlocked) return;
        if (player.__abrIosVideoResume && getActiveVideoElement()?.paused) return;
        const current = getResumeVideoProgress(player);
        const sameCounter = current.source === snapshot.source && current.element === snapshot.element;
        const frames = sameCounter && current.frames >= snapshot.frames ? current.frames - snapshot.frames : current.frames;
        const resumed = current.source === 'received' ? frames > 0 || current.bytes > (snapshot.bytes || 0) :
            frames >= CONFIG.RESUME_MIN_PLAYBACK_FPS * CONFIG.RESUME_MEDIA_GRACE_MS / 1000;
        if (resumed) {
            console.log(`[Power] Video is flowing again after resume (${current.source} delta=${frames}).`);
            return;
        }
        console.warn(`[Power] Video recovery stalled (${current.source} delta=${frames} in ${CONFIG.RESUME_MEDIA_GRACE_MS} ms).`);
        rebuildAfterResume(hiddenFor);
    }, CONFIG.RESUME_MEDIA_GRACE_MS);
}

function rebuildAfterResume(hiddenFor) {
    if (ABRState.isSwitching) return;
    // Manual picks are the viewer's choice; only auto mode carries a watchdog
    // that can own the rebuild, so leave a manual stream alone.
    if (!autoSelectActive) return;
    const now = Date.now();
    if (now - (Number(ABRState.resumeRebuildAt) || 0) < CONFIG.RESUME_REBUILD_COOLDOWN_MS) return;
    const target = ABRState.currentStream;
    if (!target) return;
    ABRState.resumeRebuildAt = now;
    console.warn(`[ABR] No video after the page resumed (hidden ${hiddenFor} ms); rebuilding ${target} on the same rung.`);
    ABRState.isSwitching = true;
    safeSwitchToStream(target, 'resume');
}

function resetSwitchStallState(streamName) {
    if (streamName !== ABRState.switchStallTarget) {
        ABRState.switchStallTarget = streamName || null;
        ABRState.switchStallCount = 0;
    }
}

function clearSwitchWatchdog() {
    if (switchWatchdogTimer) {
        clearTimeout(switchWatchdogTimer);
        switchWatchdogTimer = null;
    }
}

// An ABR switch that never paints would otherwise sit on the frozen frame until
// the embed's 20 s play timeout. A slow start is not a bad rung, though: while
// the connection is still progressing the watchdog only extends its deadline,
// and when it is truly stuck the first stall reconnects the same rung (what a
// manual switch does). Only a second consecutive stall steps down. The previous
// behaviour dropped a rung on the first 15 s stall, which walked 720p -> 360p ->
// audio while the link could still play 720p, and every step reset the embed's
// result timer so nothing recovered until a TCPlayer error arrived.
function armSwitchWatchdog(player, switchType, delayMs) {
    clearSwitchWatchdog();
    if (switchType === undefined) {
        switchType = ABRState.lastSwitchType;
        ABRState.lastSwitchType = null;
    }
    if (!switchType || switchType === 'manual') return;
    if (!autoSelectActive) return;
    const timeoutMs = delayMs || CONFIG.SWITCH_START_TIMEOUT_MS;

    switchWatchdogTimer = setTimeout(function () {
        switchWatchdogTimer = null;
        if (tcplayer !== player || !ABRState.isSwitching || !autoSelectActive) return;
        if (isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl)) {
            // Audio-only has no lower rung to fall back to: retry the stream
            // instead, and cap the retries in scheduleAudioOnlyReconnect().
            ABRState.isSwitching = false;
            console.warn(`[ABR] Audio-only switch did not start within ${timeoutMs} ms; scheduling a retry.`);
            scheduleAudioOnlyReconnect(`switch to ${ABRState.currentStream} did not start`);
            return;
        }

        const target = ABRState.currentStream;
        resetSwitchStallState(target);
        const progressing = playerHasProgress(player);

        if (ABRState.switchStallCount === 0) {
            ABRState.switchStallCount = 1;
            if (playerHasMedia(player)) {
                // Media decoded but playback never started. Before retrying,
                // check the iOS Safari autoplay case: the element is paused by
                // the browser while media is already flowing, so another
                // player.play() cannot succeed without a gesture. Report the
                // block so the embed can emit onSuccess(autoplayBlocked)
                // instead of burning another window and timing out.
                if (switchType === 'initial_start'
                    && typeof player.paused === 'function' && player.paused()) {
                    console.warn(`[ABR] Switch to ${target} has media but the element is paused; retrying playback without a prompt.`);
                    handleAutoplayBlocked(player);
                    if (player.__abrAutoplayBlocked) return;
                }
                // Media decoded but playback never started: resume instead of
                // changing rung. If it still does not paint, the next timeout
                // steps down.
                console.warn(`[ABR] Switch to ${target} has media but is not playing; retrying playback.`);
                forcePlayerPlayback(player);
                if (typeof armPlayResultTimer === 'function') armPlayResultTimer(timeoutMs + CONFIG.SWITCH_START_TIMEOUT_MS);
                armSwitchWatchdog(player, switchType, CONFIG.SWITCH_PLAY_RETRY_GRACE_MS);
                return;
            }
            if (progressing) {
                // Bytes are flowing: this is a slow attach, not a broken rung.
                // Give it one more full window before touching the ladder.
                console.warn(`[ABR] Switch to ${target} is still connecting after ${timeoutMs} ms; extending the deadline.`);
                if (typeof armPlayResultTimer === 'function') armPlayResultTimer(timeoutMs + CONFIG.SWITCH_START_TIMEOUT_MS);
                armSwitchWatchdog(player, switchType);
                return;
            }
            const lastConnectEvent = Number(player.__abrLastConnectEventAt) || 0;
            if (lastConnectEvent && Date.now() - lastConnectEvent < timeoutMs) {
                // The SDK is still handshaking or retrying its own connection
                // (1005 server-reconnect / 1007 pull-begin / 1008 pull-success).
                // Rebuilding now would restart that retry loop from zero, which
                // is exactly what a manual re-pick effectively gives it.
                const code = player.__abrLastConnectCode;
                console.warn(`[ABR] Switch to ${target} is still connecting after ${timeoutMs} ms (last WebRTC event ${code}); extending the deadline.`);
                if (typeof armPlayResultTimer === 'function') armPlayResultTimer(timeoutMs + CONFIG.SWITCH_START_TIMEOUT_MS);
                armSwitchWatchdog(player, switchType);
                return;
            }
            // No data at all: reconnect the same rung, exactly like a manual
            // switch, so the ladder does not move for a bad handshake.
            console.warn(`[ABR] Switch to ${target} did not start within ${timeoutMs} ms; reconnecting the same rung.`);
            ABRState.isSwitching = true;
            safeSwitchToStream(target, switchType);
            return;
        }

        ABRState.switchStallCount = 0;
        ABRState.switchStallTarget = null;
        const currentIndex = getCurrentStreamIndex();
        if (currentIndex < 0) {
            ABRState.isSwitching = false;
            return;
        }
        const reason = `switch to ${target} (${switchType}) did not start within ${timeoutMs} ms`;
        if (shouldRollbackUpgrade()) {
            // A failed climb goes back to the rung that was playing: this was a
            // bad upgrade, not a dead level, so the ladder must not walk on down.
            markUpgradeFailure(reason);
            console.warn(`[ABR] Stalled upgrade abandoned. ${target} -> ${ABRState.lastUpgradeFromStream}`);
            ABRState.isSwitching = true;
            safeSwitchToStream(ABRState.lastUpgradeFromStream, 'downgrade');
            return;
        }
        // Manual behaviour for every other stall: the same rung has already been
        // rebuilt once and still has not painted. If the connection never
        // delivered a single frame, this rung is not merely slow on this link:
        // land on the safe rung (360p) the way a viewer would pick a lower
        // quality, instead of leaving a frozen player to time out and report
        // -2004. When media is already flowing, changing rung cannot help (the
        // problem is the element/decoder), so the rung is left alone.
        const stallTarget = playerHasMedia(player) ? null : getStallDowngradeTarget();
        if (stallTarget && stallTarget !== target) {
            ABRState.isSwitching = false;
            console.warn(`[ABR] Switch to ${target} never delivered media within ${timeoutMs} ms; dropping to ${stallTarget}.`);
            performDowngrade(reason, false, stallTarget);
            return;
        }
        console.warn(`[ABR] Switch to ${target} is not starting; leaving the rung as it is.`);
        ABRState.isSwitching = false;
    }, timeoutMs);
}

function scheduleAudioOnlyReconnect(reason) {
    if (audioOnlyReconnectTimer) return;
    const stream = ABRState.currentStream;
    if (!stream || !isAudioOnlyStream(stream, currentWebrtcUrl)) return;
    if (audioOnlyReconnectAttempts >= CONFIG.AUDIO_ONLY_RECONNECT_MAX_ATTEMPTS) {
        console.warn(`[ABR] Audio-only reconnect skipped after ${audioOnlyReconnectAttempts} failed attempts. Waiting for bandwidth recovery.`);
        return;
    }

    console.warn(`[ABR] Audio-only reconnect scheduled in ${CONFIG.AUDIO_ONLY_RECONNECT_DELAY_MS}ms. Reason: ${reason}`);
    audioOnlyReconnectTimer = setTimeout(async () => {
        audioOnlyReconnectTimer = null;
        if (ABRState.currentStream !== stream || !isAudioOnlyStream(stream, currentWebrtcUrl)) return;
        if (ABRState.isSwitching) return;

        audioOnlyReconnectAttempts++;
        console.warn(`[ABR] Reconnecting audio-only stream after player error. stream=${stream}`);
        ABRState.isSwitching = true;
        await safeSwitchToStream(stream, 'audio_retry');
    }, CONFIG.AUDIO_ONLY_RECONNECT_DELAY_MS);
}

function getPlayerVolume() {
    return playerVolumePercent / 100;
}

function updateVolumeControl() {
    const slider = document.getElementById('playerVolume');
    const value = document.getElementById('playerVolumeValue');
    if (slider) slider.value = String(playerVolumePercent);
    if (value) value.textContent = `${playerVolumePercent}%`;
}

function updateMuteButton() {
    const icon = document.querySelector('#mutePlay i');
    if (!icon) return;
    icon.textContent = playerMuted || playerVolumePercent === 0 ? 'volume_off' : 'volume_up';
}

function applyPlayerAudioSettings() {
    if (window.PpcdnPlayer && typeof window.PpcdnPlayer.setVolume === 'function') {
        window.PpcdnPlayer.setVolume(getPlayerVolume());
    }
    if (tcplayer) {
        try {
            if (typeof tcplayer.muted === 'function') {
                tcplayer.muted(playerMuted);
            }
        } catch (e) {}
        try {
            if (typeof tcplayer.volume === 'function') {
                tcplayer.volume(getPlayerVolume());
            }
        } catch (e) {}
    } else {
        // PPCDN (ppcdn) playback drives the <video> element directly (no
        // TCPlayer instance), so apply mute/volume on the active video element.
        try {
            const vid = getActiveVideoElement();
            if (vid) {
                vid.muted = playerMuted;
                vid.volume = getPlayerVolume();
            }
        } catch (e) {}
    }
    updateMuteButton();
    updateVolumeControl();
}

function togglePlayerMuted() {
    if (playerMuted && playerVolumePercent === 0) {
        playerVolumePercent = lastNonZeroVolumePercent;
        setCookie('phil_player_volume', String(playerVolumePercent), 30);
    }
    playerMuted = !playerMuted;
    setCookie('phil_player_muted', playerMuted ? '1' : '0', 30);
    applyPlayerAudioSettings();
    if (window.PpcdnPlayer && typeof window.PpcdnPlayer.setMuted === 'function') window.PpcdnPlayer.setMuted(playerMuted);
    console.log(`[PlayerAudio] user ${playerMuted ? 'muted' : 'unmuted'} player, volume=${playerMuted ? 0 : getPlayerVolume()}`);
    if (typeof notifyMuteChange === 'function') notifyMuteChange(playerMuted);
}

function setPlayerMuted(muted, options = {}) {
    const changed = playerMuted !== !!muted;
    playerMuted = !!muted;
    if (!playerMuted && playerVolumePercent === 0) {
        playerVolumePercent = lastNonZeroVolumePercent;
        setCookie('phil_player_volume', String(playerVolumePercent), 30);
    }
    if (options.persist) {
        setCookie('phil_player_muted', playerMuted ? '1' : '0', 30);
    }
    applyPlayerAudioSettings();
    if (window.PpcdnPlayer && typeof window.PpcdnPlayer.setMuted === 'function') window.PpcdnPlayer.setMuted(playerMuted);
    console.log(`[PlayerAudio] ${playerMuted ? 'muted' : 'unmuted'} player by option, volume=${playerMuted ? 0 : getPlayerVolume()}`);
    if (changed && typeof notifyMuteChange === 'function') notifyMuteChange(playerMuted);
}

function setPlayerVolumePercent(percent) {
    const next = Math.min(100, Math.max(0, Math.round(Number(percent))));
    if (!Number.isFinite(next)) return;
    const wasMuted = playerMuted;
    playerVolumePercent = next;
    if (next > 0) lastNonZeroVolumePercent = next;
    playerMuted = next === 0;
    setCookie('phil_player_volume', String(next), 30);
    if (wasMuted !== playerMuted) setCookie('phil_player_muted', playerMuted ? '1' : '0', 30);
    applyPlayerAudioSettings();
    if (wasMuted !== playerMuted) {
        if (window.PpcdnPlayer && typeof window.PpcdnPlayer.setMuted === 'function') window.PpcdnPlayer.setMuted(playerMuted);
        if (typeof notifyMuteChange === 'function') notifyMuteChange(playerMuted);
    }
}

function compactAudioStats(audio) {
    if (!audio || Object.keys(audio).length === 0) return 'none';
    const parts = [];
    ['bitrate', 'bytesReceived', 'packetsReceived', 'packetsLost', 'jitter', 'sampleRate', 'audioLevel'].forEach(key => {
        if (audio[key] !== undefined && audio[key] !== null && audio[key] !== '') {
            parts.push(`${key}=${audio[key]}`);
        }
    });
    return parts.length ? parts.join(', ') : JSON.stringify(audio);
}

function hasActiveAudioStats(audio) {
    if (!audio || Object.keys(audio).length === 0) return false;
    const bitrate = Number.isFinite(Number(audio.bitrate)) ? Number(audio.bitrate) : 0;
    const packetsReceived = Number.isFinite(Number(audio.packetsReceived)) ? Number(audio.packetsReceived) : 0;
    const bytesReceived = Number.isFinite(Number(audio.bytesReceived)) ? Number(audio.bytesReceived) : 0;
    const audioLevel = Number.isFinite(Number(audio.audioLevel)) ? Number(audio.audioLevel) : 0;
    return bitrate > 0 || packetsReceived > 0 || bytesReceived > 0 || audioLevel > 0;
}

function logAudioStats(data) {
    const now = Date.now();
    if (now - lastAudioDebugLogTime < CONFIG.AUDIO_DEBUG_LOG_INTERVAL_MS) return;
    lastAudioDebugLogTime = now;
    const audio = data && data.audio;
    const hasAudioStats = !!(audio && Object.keys(audio).length > 0);
    const bitrate = audio && Number.isFinite(Number(audio.bitrate)) ? Math.round(Number(audio.bitrate) / 1000) : 0;
    const packetsReceived = audio && Number.isFinite(Number(audio.packetsReceived)) ? Number(audio.packetsReceived) : 0;
    const hasAudioSignal = hasAudioStats && (bitrate > 0 || packetsReceived > 0 || Number(audio.audioLevel) > 0);
    if (!hasAudioStats) {
        console.warn(`[PlayerAudio] no active audio stats from Tencent player. stream=${ABRState.currentStream}, muted=${playerMuted}, volume=${getPlayerVolume()}, stats=${compactAudioStats(audio)}`);
        return;
    }
    if (bitrate <= 0 && hasAudioSignal) {
        if (CONFIG.LOG_NORMAL_AUDIO_STATS) {
            console.log(`[PlayerAudio] stream=${ABRState.currentStream}, muted=${playerMuted}, volume=${getPlayerVolume()}, bitrate=pending, stats=${compactAudioStats(audio)}`);
        }
        return;
    }
    if (CONFIG.LOG_NORMAL_AUDIO_STATS) {
        console.log(`[PlayerAudio] stream=${ABRState.currentStream}, muted=${playerMuted}, volume=${getPlayerVolume()}, bitrate=${bitrate} kbps, stats=${compactAudioStats(audio)}`);
    }
}

function logAbrProgress(message) {
    if (!CONFIG.DEBUG) return;
    const now = Date.now();
    if (now - ABRState.lastAbrLogTime < CONFIG.ABR_LOG_INTERVAL_MS) return;
    ABRState.lastAbrLogTime = now;
    console.log(message);
}

function playbackHealthyForUpgrade() {
    const now = Date.now();
    const audioOnly = isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl);
    if (!audioOnly && ABRState.lastStallTime && now - ABRState.lastStallTime < CONFIG.UPGRADE_PROBATION_MS) return false;
    if (!audioOnly && ABRState.lastErrorTime && now - ABRState.lastErrorTime < CONFIG.UPGRADE_PROBATION_MS) return false;
    return true;
}

// Timestamps and counters are comparable only within the same receiving path.
function resetTencentMediaQuality(player) {
    if (player) player.__abrMediaQuality = null;
}

function mediaCounterDelta(current, previous, key) {
    const delta = current?.[key] - previous?.[key];
    return Number.isFinite(delta) && delta >= 0 ? delta : null;
}

function observeTencentMediaQuality(player, sample) {
    if (!autoSelectActive || player !== tcplayer || ABRState.isSwitching ||
        !canReportTencentStall(player) || player.paused()) {
        resetTencentMediaQuality(player);
        return;
    }

    const { peer, pairId, protocol, video, audio, audioOnly, fps, rtt } = sample;
    const report = audioOnly ? audio : video;
    if (!peer || !Number.isFinite(report?.timestamp)) {
        resetTencentMediaQuality(player);
        return;
    }

    const state = player.__abrMediaQuality;
    const previous = state?.sample;
    const elapsed = report.timestamp - (audioOnly ? previous?.audio : previous?.video)?.timestamp;
    if (!state || previous.peer !== peer || previous.pairId !== pairId ||
        previous.protocol !== protocol || previous.audioOnly !== audioOnly ||
        previous.video?.id !== video?.id || previous.audio?.id !== audio?.id ||
        elapsed < 0 || elapsed > CONFIG.MEDIA_SAMPLE_MAX_MS) {
        player.__abrMediaQuality = {
            sample, minRtt: Infinity, delayBaseline: null,
            settledMs: 0, badMs: 0, healthyMs: 0, fpsAverageMs: 0, fpsAverageFrames: 0,
            trialMs: 0, trialHealthyMs: 0
        };
        return;
    }
    if (!(elapsed > 0)) return;
    state.sample = sample;

    const delta = key => mediaCounterDelta(report, audioOnly ? previous.audio : previous.video, key);
    const emitted = delta('jitterBufferEmittedCount');
    const delayTotal = delta('jitterBufferDelay');
    const delay = emitted > 0 && delayTotal !== null ? delayTotal / emitted : null;
    const tcpDelay = protocol === 'tcp' && delay !== null && state.delayBaseline !== null &&
        delay - state.delayBaseline > 0.15;
    if (delay !== null) {
        // Buffer delay can settle at a new level while playback stays smooth.
        // Judge new growth against a recent baseline instead of the startup low.
        const baseline = state.delayBaseline ?? delay;
        const weight = 1 - Math.exp(-elapsed / CONFIG.MEDIA_DELAY_BASELINE_MS);
        state.delayBaseline = baseline + (delay - baseline) * weight;
    }
    if (rtt > 0) state.minRtt = Math.min(state.minRtt, rtt);
    const highRtt = rtt > 0.8 || (rtt > 0.25 && rtt - state.minRtt > 0.15);
    const received = delta('packetsReceived');
    const lost = delta('packetsLost');
    const udpLoss = protocol === 'udp' && received > 0 && lost / (received + lost) >= 0.02;
    const networkPressure = highRtt || udpLoss || tcpDelay;
    state.settledMs += elapsed;
    if (state.settledMs < CONFIG.MEDIA_SETTLE_MS) return;
    const decisionMs = Math.min(elapsed, Date.now() - ABRState.startupObservationUntil);
    if (decisionMs <= 0) return;

    const decoded = mediaCounterDelta(video, previous.video, 'framesDecoded');
    const arrivals = mediaCounterDelta(video, previous.video, 'framesReceived');
    const rate = frames => frames === null ? null : frames * 1000 / elapsed;
    const decodedFps = rate(decoded);
    const threshold = PLAYBACK_LOW_FPS_THRESHOLD;
    const froze = delta('freezeCount') > 0;
    const longFreeze = delta('totalFreezesDuration') >= 0.5;
    const droppedFrames = delta('framesDropped');
    const lowFps = decodedFps !== null && decodedFps < threshold;
    const videoDegraded = decoded === 0 || longFreeze || (lowFps &&
        ((Number.isFinite(fps) && fps < threshold) || rate(arrivals) >= threshold ||
         rate(emitted) >= threshold || droppedFrames > 0 || froze || networkPressure));
    const audioSamples = mediaCounterDelta(audio, previous.audio, 'jitterBufferEmittedCount');
    const audioPackets = mediaCounterDelta(audio, previous.audio, 'packetsReceived');
    const audioProgress = audioSamples > 0 || (audioSamples === null && audioPackets > 0);
    const bad = !audioOnly && videoDegraded;
    const healthy = !networkPressure && (audioOnly ? audioProgress :
        decodedFps !== null && decodedFps >= threshold && !froze &&
        (!Number.isFinite(fps) || fps >= threshold) && audioSamples !== 0);
    state.badMs = bad ? state.badMs + decisionMs : 0;
    if (healthy) {
        state.healthyMs += decisionMs;
        const measuredFps = Number.isFinite(fps) ? fps : decodedFps;
        if (Number.isFinite(measuredFps)) {
            state.fpsAverageMs += decisionMs;
            state.fpsAverageFrames += measuredFps * decisionMs;
        }
    } else {
        state.healthyMs = 0;
        state.fpsAverageMs = 0;
        state.fpsAverageFrames = 0;
    }

    const details = `transport=${protocol || '-'} fps=${decodedFps?.toFixed(1) ?? '-'} ` +
        `rtpLoss=${lost ?? '-'} jitterDelayMs=${delay === null ? '-' : Math.round(delay * 1000)} ` +
        `rttMs=${rtt > 0 ? Math.round(rtt * 1000) : '-'} freeze=${froze}`;

    if (state.badMs >= CONFIG.MEDIA_DOWNGRADE_MS) {
        if (networkPressure) markNetworkIssue(`WebRTC media degraded (${details})`);
        const target = getPreviousQualityStreamName(getCurrentStreamIndex());
        if (target || shouldRollbackUpgrade()) performDowngrade(`WebRTC media degraded (${details})`, false, target);
        return;
    }

    if (shouldRollbackUpgrade()) {
        state.trialMs += elapsed;
        if (healthy) state.trialHealthyMs += elapsed;
        if (healthy && state.trialMs >= CONFIG.UPGRADE_PROBATION_MS &&
            state.trialHealthyMs >= CONFIG.UPGRADE_PROBATION_HEALTHY_MS) {
            ABRState.lastUpgradeFromStream = null;
            ABRState.upgradeFailureCount = 0;
            console.log(`[ABR] WebRTC upgrade confirmed: ${ABRState.currentStream} (${details})`);
        } else if (state.trialMs >= CONFIG.UPGRADE_PROBATION_LIMIT_MS) {
            performDowngrade(`WebRTC upgrade did not stabilize (${details})`);
        }
        return;
    }

    const target = getNextQualityStreamName(getCurrentStreamIndex());
    if (!target) return;
    const originalUpgrade = getQualityKey(getStreamProfile(target)) === 'original';
    const healthyRequiredMs = originalUpgrade
        ? CONFIG.ORIGINAL_UPGRADE_HEALTHY_MS : CONFIG.MEDIA_UPGRADE_HEALTHY_MS;
    const averageFps = state.fpsAverageMs > 0 ? state.fpsAverageFrames / state.fpsAverageMs : 0;
    if (state.healthyMs < healthyRequiredMs ||
        (originalUpgrade && (state.fpsAverageMs < healthyRequiredMs || averageFps < CONFIG.ORIGINAL_UPGRADE_FPS_AVERAGE)) ||
        ABRState.lowPowerMode || Date.now() < ABRState.upgradeBackoffUntil || !playbackHealthyForUpgrade()) return;
    performUpgrade(target, `WebRTC playback healthy for ${Math.round(state.healthyMs / 1000)}s` +
        `${originalUpgrade ? ` avgFps=${averageFps.toFixed(1)}` : ''} (${details})`);
}

// A fatal player error keeps the emergency landing unless there is an upgrade
// trial in progress. In that case it returns to the rung that last played.
function getFatalDowngradeTarget() {
    if (shouldRollbackUpgrade()) return ABRState.lastUpgradeFromStream;
    const currentIndex = getCurrentStreamIndex();
    if (currentIndex > 0) {
        return getDowngradeTargetStreamName(currentIndex) || getPreviousQualityStreamName(currentIndex);
    }
    return getPreviousQualityStreamName(currentIndex);
}

// A rung that errored before it ever painted is a failed start, not proof the
// rung is dead: a manual viewer would simply pick the same quality again. Retry
// the same rung once (the retry is capped per rung by errorRetriedStream), then
// let the normal fatal-error downgrade take over if it fails again.
function shouldRetrySameRungAfterError() {
    if (!autoSelectActive) return false;
    if (!ABRState.currentStream) return false;
    if (ABRState.currentStreamHasPlayed) return false;
    // A climb that never started rolls back to where it came from; it must not
    // be retried as if it were a bad downgrade landing.
    if (ABRState.lastUpgradeFromStream) return false;
    if (ABRState.errorRetriedStream === ABRState.currentStream) return false;
    return true;
}

function retrySameRungAfterError(errCode) {
    if (!shouldRetrySameRungAfterError()) return false;
    const target = ABRState.currentStream;
    ABRState.errorRetriedStream = target;
    console.warn(`[ABR] Player error ${errCode} on ${target} before its first frame; retrying the same rung once.`);
    ABRState.isSwitching = true;
    safeSwitchToStream(target, 'error_retry');
    return true;
}

function performDowngrade(reason, force = false, targetOverride = null) {
    if (!autoSelectActive || (ABRState.isSwitching && !force)) return;

    if (shouldRollbackUpgrade() || force) markUpgradeFailure(reason);
    const targetStream = force ? getFatalDowngradeTarget() || CONFIG.DEFAULT_FALLBACK_STREAM :
        ABRState.lastUpgradeFromStream || targetOverride || getStallDowngradeTarget();
    if (force) {
        console.warn(`[ABR] DOWNGRADE triggered on fatal error! ${reason}. ${ABRState.currentStream} -> ${targetStream}`);
        ABRState.isSwitching = true;
        safeSwitchToStream(targetStream, 'downgrade');
        return;
    }
    const currentIndex = getCurrentStreamIndex();
    const targetIndex = STREAM_LADDER.findIndex(s => s.name === targetStream);
    const currentRank = getQualityRank(STREAM_LADDER[currentIndex]);
    const targetRank = getQualityRank(STREAM_LADDER[targetIndex]);
    if (targetStream !== ABRState.currentStream && targetIndex >= 0 && targetRank >= 0 && targetRank < currentRank) {
        console.warn(`[ABR] DOWNGRADE triggered! Reason: ${reason}. ${ABRState.currentStream} -> ${targetStream}`);
        ABRState.isSwitching = true;
        safeSwitchToStream(targetStream, 'downgrade');
    }
}

function performUpgrade(targetStream, reason) {
    if (!autoSelectActive) return;
    if (ABRState.isSwitching) return;
    if (Date.now() < ABRState.upgradeBackoffUntil) {
        console.log(`[ABR] Upgrade ignored during failure backoff (${reason}).`);
        return;
    }
    if (!playbackHealthyForUpgrade()) {
        console.log(`[ABR] Upgrade ignored because playback is not healthy. Reason: ${reason}`);
        return;
    }

    const currentIndex = getCurrentStreamIndex();
    const currentRank = getQualityRank(STREAM_LADDER[currentIndex]);
    if (currentRank >= QUALITY_ORDER.length - 1) return;

    const targetIndex = STREAM_LADDER.findIndex(s => s.name === targetStream);
    const targetRank = getQualityRank(STREAM_LADDER[targetIndex]);
    if (ABRState.lowPowerMode && targetRank > getQualityRank(CONFIG.LOW_POWER_MAX_QUALITY)) {
        console.log(`[ABR] Upgrade to ${targetStream} blocked by low power mode (cap ${CONFIG.LOW_POWER_MAX_QUALITY}).`);
        return;
    }
    if (targetStream && targetIndex >= 0 && targetStream === getNextQualityStreamName(currentIndex)) {
        console.log(`[ABR] UPGRADE triggered! Reason: ${reason}. ${ABRState.currentStream} -> ${targetStream}`);
        ABRState.isSwitching = true;
        ABRState.lastUpgradeFromStream = ABRState.currentStream;
        safeSwitchToStream(targetStream, 'upgrade');
    }
}

/* ------------------------
   Player Lifecycle & Events
   ------------------------ */

const playerHandlers = {
  debug: null,
  webrtcstats: null,
  events: new Map()
};

// TXLivePlayer WebRTC lifecycle codes delivered through TCPlayer's `debug`
// event. 1005 means the SDK itself is reconnecting; seeing any of these while a
// switch is settling means "still connecting", not "dead".
const WEBRTC_EVENT_NAMES = {
  1001: 'stream-begin',
  1002: 'server-connected',
  1003: 'play-begin',
  1004: 'play-stop',
  1005: 'server-reconnect',
  1006: 'stream-empty',
  1007: 'pull-begin',
  1008: 'pull-success'
};

function reportPlayDuration() {
  if (!playDurationReport) return;
  const now = performance.now();
  const duration = Math.round(now - playDurationReport.lastReportedAt);
  if (duration <= 0) return;
  playDurationReport.lastReportedAt = now;
  ApiPostEndPlay(playDurationReport.source, duration);
}

function startPlayDurationReporting(source) {
  if (!source || playDurationReport) return;
  playDurationReport = {
    source,
    lastReportedAt: performance.now(),
    timer: setInterval(reportPlayDuration, PLAY_DURATION_REPORT_MS)
  };
}

function stopPlayDurationReporting() {
  if (!playDurationReport) return;
  clearInterval(playDurationReport.timer);
  reportPlayDuration();
  playDurationReport = null;
}

function destroyPlayer() {
  cancelIosVideoResume(tcplayer);
  clearAutoplayBlockedState(tcplayer);
  window.WebRtcPresentation?.detach();
  window.HttpStreamPlayer?.destroy();
  if (monitorTimer) { clearInterval(monitorTimer); monitorTimer = null; }
  stopPlayDurationReporting();
  clearSwitchWatchdog();
  clearAudioOnlyReconnectTimer();
  localAudioOnlyMode = false;
  localAudioOnlySourceStream = null;
  if (typeof stopSnapshotStoreLoop === 'function') stopSnapshotStoreLoop();
  // 切流/停止会销毁播放器：若正在录像则自动停止并保存已录内容
  if (typeof stopRecording === 'function' && typeof isRecordingActive === 'function' && isRecordingActive()) {
    stopRecording();
  }
  try {
    if (tcplayer) {
      if (playerHandlers.debug) tcplayer.off('debug', playerHandlers.debug);
      if (playerHandlers.webrtcstats) tcplayer.off('webrtcstats', playerHandlers.webrtcstats);
      for (const [evt, h] of playerHandlers.events) {
        tcplayer.off(evt, h);
      }
    }
  } catch(e){}
  try {
    // TCPlayer's WebRTC tech keeps its TXLivePlayer under
    // tech_.webrtcProvider.webrtcPlayer; player.dispose() does not reliably
    // stop it (the provider is only disposed by handleSource on a source
    // switch), so stop it explicitly. A leaked WebRTC connection keeps
    // receiving packets and interferes with the ppcdn player's FPS.
    const provider = tcplayer && tcplayer.tech_ && tcplayer.tech_.webrtcProvider;
    if (provider && typeof provider.dispose === 'function') {
      provider.dispose();
    } else if (provider && provider.webrtcPlayer && typeof provider.webrtcPlayer.stopPlay === 'function') {
      provider.webrtcPlayer.stopPlay();
    }
  } catch(e){}
  detachResolutionMonitor();
  clearTencentIceTransport(tcplayer);
  try { if (tcplayer && tcplayer.dispose) tcplayer.dispose(); } catch(e){}
  tcplayer = null;
  try { if (typeof PpcdnPlayer !== 'undefined' && PpcdnPlayer && typeof PpcdnPlayer.destroy === 'function') PpcdnPlayer.destroy(); } catch(e){}
  cleanupPlayerDom();
}

function attachPlayer(options) {
  playerGeneration += 1;
  if (!options.abrSwitch) {
    ABRState.lastUpgradeFromStream = null;
      ABRState.startupObservationUntil = options.initialStart && autoSelectActive ? Infinity : 0;
    resetUpgradeFailureState();
  }
  // Idempotent; main.js also calls this at startup. It is here so a standalone
  // abrplayer.js usage (or a page that never runs main.js) still gets the
  // battery/page-suspension handling.
  if (typeof initPowerMonitor === 'function') initPowerMonitor();
  // A freshly attached player has not painted yet. If it dies before its first
  // frame the ABR retries the same rung once (manual behaviour) instead of
  // dropping a level.
  ABRState.currentStreamHasPlayed = false;
  // The first auto start is a start, not an idle player. On a weak link Safari
  // can hold a WebRTC attach that never paints and never raises a fatal error;
  // supervising it like an ABR switch is what retries it instead of leaving the
  // embed on a dead attempt. Manual picks stay unsupervised.
  const superviseInitialStart = !!options.initialStart && autoSelectActive;
  if (superviseInitialStart) {
    ABRState.isSwitching = true;
    console.log(`[ABR] Supervising the initial ${ABRState.currentStream || 'auto'} start (${CONFIG.SWITCH_START_TIMEOUT_MS} ms window).`);
  }
  // When handing over to audio-only, capture the frame that is still on screen
  // before destroyPlayer() tears the video element down.
  if (options.audioOnly && tcplayer && typeof captureAndStoreSnapshot === 'function') {
    captureAndStoreSnapshot(ABRState.currentStream, true);
  }
  destroyPlayer();
  applyCanvasLayout(currentCanvasProfile);
  const videoElement = createVideoElementIfMissing();
  if (videoElement) {
    videoElement.muted = playerMuted;
    videoElement.defaultMuted = playerMuted;
    videoElement.volume = getPlayerVolume();
  }
  // Keep the cover on top of the freshly created player until it paints.
  if (typeof reattachFrozenFrame === 'function') reattachFrozenFrame();

  const audioOnly = !!options.audioOnly || isAudioOnlyStream(ABRState.currentStream, options.source);
  const videoOnlyTest = !audioOnly && new URLSearchParams(window.location?.search).get('tencentVideoOnly') === '1';
  localAudioOnlyMode = audioOnly;
  localAudioOnlySourceStream = audioOnly ? (options.audioOnlySourceStream || getBareStreamNameFromUrl(options.source) || null) : null;
  // Freshly entering audio-only (or reconnecting it) restarts the upgrade dwell.
  setVideoPlaybackVisible(!audioOnly);
  if (audioOnly && typeof renderAudioFallbackSnapshot === 'function') {
    // Show the last captured frame immediately instead of a blank player.
    renderAudioFallbackSnapshot(ABRState.currentStream);
  }
  
  const cfg = {
    autoplay: true,
    muted: playerMuted,
    webrtcConfig: {
      // TXLivePlayer reports -2004 (PLAY_ERR_SERVER_DISCONNECT) only after its
      // own reconnect attempts are exhausted: connectRetryCount retries spaced
      // connectRetryDelay apart, each with connectTimeout to connect. Its
      // internal default is 3; with 1 the player gave up after ~11 s at the
      // exact moment the link was recovering, while a manual quality re-pick
      // seconds later connected in ~2 s. Keep the SDK's own budget.
      connectTimeout: 5,
      connectRetryDelay: 1,
      connectRetryCount: 3,
      receiveVideo: !audioOnly,
      receiveAudio: !videoOnlyTest,
      fallback: false,
      showLog: false
    },
    language: 'zh-CN',
    reportable: false,
    sources: [options.source]
  };

  try { tcplayer = new TCPlayer('tx-player', cfg); } 
  catch (e) { 
      console.error('TCPlayer init fail', e); 
      ABRState.isSwitching = false;
      if (typeof notifyPlayFailure === 'function') {
          notifyPlayFailure({
              reason: 'player-init-failed',
              message: String(e && e.message || e || 'TCPlayer init failed'),
              stream: ABRState.currentStream || ''
          });
      }
      return; 
  }
  if (typeof armPlayResultTimer === 'function') armPlayResultTimer();
  const player = tcplayer;
  const selectedQuality = getQualityKey(options.quality);
  const streamName = getBareStreamNameFromUrl(options.source);
  const profile = getStreamProfile(ABRState.currentStream) || (streamName && getStreamProfile(streamName));
  const quality = audioOnly ? 'bottom' : selectedQuality && selectedQuality !== 'auto'
    ? selectedQuality : getQualityKey(profile) || getStreamNameQualityKey(streamName) || 'standard';
  configureTencentIceTransport(player, quality);
  player.__abrTencentVideoOnlyTest = videoOnlyTest;
  if (videoOnlyTest) console.log('[Tencent-Diag] Receiving video only with native presentation');
  configureTencentPlayoutBuffer(player);
  if (typeof refreshTencentPlayStats === 'function') refreshTencentPlayStats(player);
  // TCPlayer exposes the browser's autoplay block as its own `blocked` event.
  // The WebRTC tech fires it when TXLivePlayer reports -2003 while the video
  // track is active (media flowing but the <video> element is paused), and the
  // non-WebRTC autoplay path fires it when play() rejects. The play() promise
  // we catch below is not reliable: video.js silences the deferred play-on-
  // loadstart promise and TCPlayer's autoplay catch only covers non-WebRTC
  // sources, so on iOS Safari the rejection never reaches handlePlayRejection.
  // Without this listener the embed reports neither onAutoplayBlocked nor the
  // autoplay-blocked onSuccess, and the parent's loading mask stays up until
  // the viewer re-picks a quality (which supplies the user gesture).
  player.on('blocked', function () {
    if (tcplayer !== player) return;
    handleAutoplayBlocked(player);
  });
  const attachAt = Date.now();
  // Media-stall bookkeeping for this player instance (see
  // maybeDowngradeForMediaStall): `__abrLastVideoAt` only moves when the
  // cumulative counters prove new frames arrived.
  player.__abrMediaSeen = false;
  player.__abrMediaStallHandled = false;
  resetTencentStall(player);
  player.__abrLastStatsAt = 0;
  player.__abrLastVideoAt = 0;
  player.__abrLastVideoBytes = 0;
  player.__abrLastVideoFrames = 0;
  armSwitchWatchdog(player, superviseInitialStart ? 'initial_start' : undefined);
  applyPlayerAudioSettings();
  try {
      player.ready(function() {
          // A newer switch may have replaced this player while it was loading.
          if (tcplayer !== player) return;
          attachResolutionMonitor();
          applyPlayerAudioSettings();
          const playResult = player.play && player.play();
          if (playResult && typeof playResult.catch === 'function') {
              playResult.catch(err => handlePlayRejection(player, err, 'play request'));
          }
      });
  } catch (e) {}

  playerHandlers.debug = async function(event) {
    // Ignore events emitted by a player a newer switch already replaced.
    if (tcplayer !== player) return;
    try {
      const d = event && event.data;
      if (!d) return;
      if (d.code >= 1001 && d.code <= 1008) {
          // Connection lifecycle. A switch is only dead when none of these has
          // arrived for a full window; fresh ones mean the SDK is connecting or
          // retrying, so the watchdog must not rebuild the player underneath it.
          player.__abrLastConnectEventAt = Date.now();
          player.__abrLastConnectCode = d.code;
          if (CONFIG.LOG_WEBRTC_EVENTS) {
              console.log(`[WebRTC] event=${d.code} ${WEBRTC_EVENT_NAMES[d.code] || ''} after ${Date.now() - attachAt} ms (${ABRState.currentStream || 'stream'})`);
          }
      }
      if (d.code === 1009) beginTencentBuffering(player);
      else if (d.code === 1010) finishTencentBuffering(player);
    } catch(e){}
  };
  tcplayer.on('debug', playerHandlers.debug);

  playerHandlers.webrtcstats = function(event){
    // Ignore events emitted by a player a newer switch already replaced.
    if (tcplayer !== player) return;
    try {
      const data = event.data;
      player.__abrLastStatsAt = Date.now();
      if (!player.__abrFirstStatsAt) {
        player.__abrFirstStatsAt = Date.now();
        const audioActive = hasActiveAudioStats(data && data.audio);
        console.log(`[Stats] first data after ${Date.now() - attachAt} ms (audio=${audioActive ? 'yes' : 'no'}, video=${Number(data && data.video && data.video.bitrate) || 0})`);
      }
      logAudioStats(data);
      if (data && data.video) {
        // Liveness for the switch watchdog: the connection is delivering a
        // video track, so a missing `playing` event is a playback problem, not
        // a reason to change rung.
        const bytes = Number(data.video.bytesReceived) || 0;
        const frames = Number(data.video.framesReceived) || 0;
        const bitrate = Number(data.video.bitrate) || 0;
        if (bytes > 0 || frames > 0 || bitrate > 0) player.__abrMediaSeen = true;
        // Liveness for the media-stall check: only the cumulative counters prove
        // frames are still arriving.
        recordVideoProgress(player, data.video);
      }
      if (hasActiveAudioStats(data && data.audio)) {
          ABRState.lastErrorCode = null;
          audioOnlyReconnectAttempts = 0;
          clearAudioOnlyReconnectTimer();
      }
      
      if (typeof onPlayStats === 'function') onPlayStats(data, player);
    } catch(e){}
  };
  tcplayer.on('webrtcstats', playerHandlers.webrtcstats);

  const commonEvents = ['loadstart','error','waiting','playing','play','pause','ended'];
  commonEvents.forEach(function(evt){
    const handler = async function(event){
        // Ignore events emitted by a player a newer switch already replaced.
        if (tcplayer !== player) return;
        if (evt === 'play') {
          ABRState.userPaused = false;
          startPlayTime = Date.now();
        } else if (evt === 'ended') {
          cancelIosVideoResume(player);
          stopPlayDurationReporting();
        } else if (evt === 'pause') {
          player.__abrUpgradeTrialMonitorAt = 0;
          resetTencentStall(player);
          player.__abrLastVideoAt = 0;
          stopPlayDurationReporting();
          // Only a pause right after a real input is the viewer's own: Safari
          // pauses media while suspending the page and may deliver that pause
          // before the visibility event, so "page looks visible" is not enough.
          const pauseWindow = isIosPlaybackDevice() ? CONFIG.IOS_VIDEO_PAUSE_GESTURE_MS : CONFIG.USER_PAUSE_INPUT_WINDOW_MS;
          if (isPageVisible() && !ABRState.isSwitching && ABRState.lastUserInputAt
              && Date.now() - ABRState.lastUserInputAt < pauseWindow) {
              ABRState.userPaused = true;
              cancelIosVideoResume(player);
              console.log('[Power] Playback paused by the viewer.');
          } else {
              resumeIosVideo(player);
          }
        } else if (evt === 'waiting') {
          beginTencentBuffering(player);
        } else if (evt === 'playing') {
          if (ABRState.startupObservationUntil === Infinity) {
              ABRState.startupObservationUntil = Date.now() + CONFIG.MEDIA_STARTUP_OBSERVATION_MS;
          }
          cancelIosVideoResume(player);
          if (finishTencentBuffering(player) || tcplayer !== player) return;
          clearAutoplayBlockedState(player);
          ABRState.userPaused = false;
          clearSwitchWatchdog();
          resetSwitchStallState(null);
          const runtimeAudioOnly = audioOnly || localAudioOnlyMode || isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl);
          if (!runtimeAudioOnly) {
            if (player.videoWidth() && player.videoHeight()) {
              player.__abrVideoLoadTimeMs ??= Date.now() - attachAt;
              if (typeof refreshTencentPlayStats === 'function') refreshTencentPlayStats(player);
            }
            // Fixed canvas: fwh = 1280x720, fwv = 720x1280 (see getCanvasProfile).
            updateCanvasProfile(ABRState.currentStream);
          }
          const diffMs = Date.now() - startPlayTime;
          const playback = describePlaybackStream(tcplayer.videoWidth(), tcplayer.videoHeight());
          const sourceSuffix = playback.source && playback.source !== playback.stream ? `, source=${playback.source}` : '';
          console.log(
            `[Player] playing stream=${playback.stream}${sourceSuffix}, quality=${playback.quality}, level=${playback.level}, codec=${playback.codec}, %cresolution=${playback.resolution}%c, loadTime=${diffMs} ms`,
            'font-size: 16px; font-weight: bold;',
            ''
          );
          if (typeof notifyPlaySuccess === 'function') {
              notifyPlaySuccess({
                  stream: playback.stream,
                  streamSource: playback.source,
                  quality: playback.quality,
                  codec: playback.codec,
                  resolution: playback.resolution,
                  audioOnly: runtimeAudioOnly,
                  loadTimeMs: diffMs
              });
          }
          applyPlayerAudioSettings();
          if (runtimeAudioOnly) {
            setVideoPlaybackVisible(false);
            console.log('[Player] audio-only stream active, video playback stopped.');
            if (typeof renderAudioFallbackSnapshot === 'function') {
              renderAudioFallbackSnapshot(ABRState.currentStream);
            }
          } else {
            setVideoPlaybackVisible(true);
            unfreezeLastFrame();
            if (shouldStoreFallbackSnapshot(ABRState.currentStream) && typeof startSnapshotStoreLoop === 'function') {
              startSnapshotStoreLoop(ABRState.currentStream);
            } else if (typeof stopSnapshotStoreLoop === 'function') {
              stopSnapshotStoreLoop();
            }
          }

          let diffFromLastPlay = -1;
          if (startPlayTimeLast !== -1){
              diffFromLastPlay = startPlayTime - startPlayTimeLast;
          }
          if (!ABRState.currentStreamHasPlayed || diffMs >= 50) {
              ApiPostStartPlay(currentWebrtcUrl, true, "ok", diffMs, diffFromLastPlay, supportsHEVC());
          }
          startPlayTimeLast = new Date();
          
          if (tcplayer === player) startPlayDurationReporting(options.source);

          ABRState.isSwitching = false;
          // The rung painted: a later error is a real degradation, not a failed
          // start, so the same-rung retry no longer applies. Reset it so the
          // rung can use its retry again on a future visit.
          ABRState.currentStreamHasPlayed = true;
          ABRState.errorRetriedStream = null;

        } else if (evt === 'error') {
            clearSwitchWatchdog();
            const errCode = event && event.data && event.data.code;
            const audioOnlyError = isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl);
            const logFn = audioOnlyError ? console.warn : console.error;
            logFn(`[Player Error] CODE:${errCode}`);
            if (errCode === -2004) {
                console.warn('[ABR] -2004 = PLAY_ERR_SERVER_DISCONNECT: TXLivePlayer exhausted its WebRTC reconnect attempts (connectRetryCount 3, connectRetryDelay 1 s). It is a connection failure, not an invalid URL: a bad stream/address surfaces as -2002 (pull failed) or -2003 (play failed).');
            }
            ABRState.lastErrorTime = Date.now();
            ABRState.lastErrorCode = errCode;
            resetTencentMediaQuality(player);
            if (isFatalPlayerError(errCode)) {
                if (audioOnlyError) {
                    console.warn(`[ABR] Ignored player error ${errCode} on audio-only fallback stream; scheduling a reconnect.`);
                    clearPlayerErrorState();
                    ABRState.isSwitching = false;
                    // Audio-only is the last resort, so a silent failure here
                    // leaves the player dead. Retry it; a live audio track
                    // resets the attempt counter via webrtcstats and cancels
                    // the pending reconnect, so healthy sessions are not
                    // interrupted.
                    scheduleAudioOnlyReconnect(`Player Error Code: ${errCode}`);
                    return;
                }
                if (Number(errCode) === -2004) {
                    const bufferingMs = player.__abrBufferingSince ? Date.now() - player.__abrBufferingSince : 0;
                    if (downgradeForHeavyLag(Math.max(bufferingMs, mediaStallMs(player)), 'before connection failure')) return;
                    const stalledSince = player.__abrVideoStallSince || player.__abrBufferingSince;
                    if (stalledSince) reportTencentStall(player, Date.now() - stalledSince);
                }
                if (shouldRollbackUpgrade()) {
                    performDowngrade(`Player Error Code: ${errCode}`, true);
                    return;
                }
                // The rung the ABR just switched to never painted: retry it once
                // the way a viewer would re-pick the same quality, before the
                // ladder walks down. Let attachPlayer() tear the dead player
                // down (manual order) instead of removing the DOM here.
                if (retrySameRungAfterError(errCode)) {
                    return;
                }
                if (errCode === -2004 && fallbackUnderscoreToLegacy(`Player Error Code: ${errCode}`)) {
                    return;
                }
                if (downgradeHevcForNetworkIssue(`Player Error Code: ${errCode}`)) {
                    return;
                }
                if (fallbackHevcToH264(`Player Error Code: ${errCode}`)) {
                    return;
                }
                // console.error(`[Health] Marking ${ABRState.currentStream} as DEAD (Offline).`);
                // ABRState.isSwitching = false;

                // const currentProfile = getStreamProfile(ABRState.currentStream);
                // if (currentProfile) {
                //     currentProfile.online = false;
                // }
                performDowngrade(`Player Error Code: ${errCode}`, true);
                if (typeof notifyPlayFailure === 'function' && !autoSelectActive) {
                    notifyPlayFailure({
                        reason: 'player-error',
                        code: errCode,
                        message: `player error code ${errCode}`,
                        stream: ABRState.currentStream || ''
                    });
                }
            }
      }
    };
    playerHandlers.events.set(evt, handler);
    tcplayer.on(evt, handler);
  });

  if (!monitorTimer) { 
    startMonitorLoop();
  }
}

function startMonitorLoop() {
    if (monitorTimer) clearInterval(monitorTimer);

    monitorTimer = setInterval(() => {
        const tickAt = Date.now();
        const lastTickAt = Number(ABRState.lastMonitorTickAt) || 0;
        ABRState.lastMonitorTickAt = tickAt;
        if (lastTickAt && tickAt - lastTickAt > CONFIG.PAGE_SUSPEND_GAP_MS && isPageVisible()) {
            // The interval did not run for a full window: the page was frozen
            // without a visibility event (or the event was missed). Treat it as
            // a resume so a zombie player is not left alone.
            console.warn(`[Power] Monitor loop gap ${tickAt - lastTickAt} ms; treating it as a page resume.`);
            handlePageResume('timer gap', tickAt - lastTickAt);
        }
        if (!tcplayer || !autoSelectActive || !ABRState.currentStream) return;
        if (tcplayer.__abrAutoplayBlocked) return;

        if (ABRState.isSwitching) return;

        // A stream that stopped delivering video lands on
        // 360p here even when the SDK never reported a buffer stall.
        if (maybeDowngradeForMediaStall()) return;

        // Re-apply the ABR-only battery ceiling: a low-battery event during a
        // switch (or before the player attached) has no rung to cap yet.
        if (enforceLowPowerQualityCap('monitor tick')) return;

        // A new rung may paint even when its WebRTC stats are unavailable.
        // Bound the trial in foreground playing time in that case as well.
        if (!shouldRollbackUpgrade() || !canReportTencentStall(tcplayer) || tcplayer.paused()) {
            tcplayer.__abrUpgradeTrialMonitorAt = 0;
            return;
        }
        tcplayer.__abrUpgradeTrialMonitorAt ||= tickAt;
        if (tickAt - tcplayer.__abrUpgradeTrialMonitorAt >= CONFIG.UPGRADE_STATS_TIMEOUT_MS) {
            performDowngrade('WebRTC upgrade could not be confirmed');
        }
    }, CONFIG.MONITOR_INTERVAL_MS);
}

async function safeSwitchToStream(streamKey, switchType = 'manual') {
  const switchGen = playerGeneration;
  const keepTrial = switchType === 'upgrade' || (switchType === 'resume' && shouldRollbackUpgrade());
  const targetAudioOnlyByName = isAudioOnlyStream(streamKey, '');
  const playbackStreamKey = targetAudioOnlyByName ? getAudioOnlyPlaybackStreamName(streamKey) : streamKey;
  resetTencentMediaQuality(tcplayer);
  // Same pre-flight as a manual quality pick (main.js:startLevelStream): run the
  // capability/stat init that every manual switch awaits, so an ABR switch
  // enters attachPlayer through the identical sequence (and logs the same
  // [Init] line). Both calls are memoized after startup and return immediately.
  console.log('[Init] Checking capabilities...');
  try { if (typeof initStatApiConfig === 'function') await initStatApiConfig(); } catch (e) {}
  try { if (typeof detectHevcCapability === 'function') await detectHevcCapability(); } catch (e) {}
  if (switchGen !== playerGeneration) {
      console.warn(`[Switch] ${streamKey} superseded by a newer player before the URL was resolved; aborting.`);
      return;
  }

  // Resolve through the level API first so per-level address overrides apply.
  let level = getQualityKey(getStreamProfile(streamKey));
  if (level === 'bottom' || level === 'auto') level = 'standard';
  let url = level && typeof getWebrtcUrlForLevel === 'function' ? await getWebrtcUrlForLevel(level) : null;
  if (!url) url = await getWebrtcUrl(playbackStreamKey);
  if (switchGen !== playerGeneration) {
      console.warn(`[Switch] ${streamKey} superseded by a newer player while resolving the URL; aborting.`);
      return;
  }
  if (!url) {
      console.warn(`[Switch] Failed to get URL for ${playbackStreamKey}`);
      if (switchType === 'upgrade') {
          markUpgradeFailure('upgrade URL unavailable');
          ABRState.lastUpgradeFromStream = null;
      }
      if (!keepTrial) ABRState.lastUpgradeFromStream = null;
      ABRState.isSwitching = false;
      return;
  }
  if (switchType === 'upgrade' && isCurrentVideoSource(url)) {
      ABRState.isSwitching = false;
      ABRState.lastUpgradeFromStream = null;
      return;
  }
  const targetAudioOnly = targetAudioOnlyByName || isAudioOnlyStream(streamKey, url);
  if (!targetAudioOnly) {
      exitLocalAudioOnlyMode();
      audioOnlyReconnectAttempts = 0;
      clearAudioOnlyReconnectTimer();
  }
  if (targetAudioOnly) {
      // Audio-only keeps this frame until the next video playback.
      freezeLastFrame({ permanent: true });
      setVideoPlaybackVisible(false);
  } else {
      freezeLastFrame();
      setVideoPlaybackVisible(true);
  }

  const actualStream = getBareStreamNameFromUrl(url) || playbackStreamKey;
  const sourceSuffix = actualStream !== streamKey ? ` via ${actualStream}` : '';
  console.log(`[Switch] Executing switch to: ${streamKey}${sourceSuffix}`);
  ABRState.currentStream = streamKey;
  ABRState.lastSwitchType = switchType;
  // Moving to a different rung gives it its own single same-rung error retry.
  if (ABRState.errorRetriedStream && ABRState.errorRetriedStream !== streamKey) {
      ABRState.errorRetriedStream = null;
  }
  resetSwitchStallState(streamKey);
  if (switchType === 'manual') resetUpgradeFailureState();
  if (!keepTrial) ABRState.lastUpgradeFromStream = null;
  currentWebrtcUrl = url;
  const webrtcInput = document.getElementById('webrtc');
  if (webrtcInput) webrtcInput.value = url;
  setCookie('phil_stream_choice', streamKey, 1);
  setCookie('phil_stream_url', url, 1);

  if (typeof beginPlayAttempt === 'function') beginPlayAttempt('abr');
  attachPlayer({
      source: url,
      quality: level,
      audioOnly: targetAudioOnly,
      audioOnlySourceStream: targetAudioOnly ? playbackStreamKey : '',
      abrSwitch: true
  });
  // The frozen cover stays up here on purpose: it is removed by the new
  // player's `playing` handler (or the guard/error path), not right after
  // attachPlayer(), which would reveal a still-empty player.
}

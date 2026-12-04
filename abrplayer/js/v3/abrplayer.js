const CONFIG = {
  DEBUG: true,
  SCRIPT_VERSION: 'v1.5.14',
  ABR_SWITCH_COOLDOWN_MS: 50000,
  MONITOR_INTERVAL_MS: 2000,
  UPGRADE_PROBE_INTERVAL_MS: 12000,
  BANDWIDTH_LOG_INTERVAL_MS: 60000,
  ABR_PROBE_LOG_INTERVAL_MS: 60000,
  AUDIO_DEBUG_LOG_INTERVAL_MS: 60000,
  LOG_NORMAL_AUDIO_STATS: false,
  // The SDK emits 1001-1008 for every connect/retry attempt; on a weak link
  // that is a line every second. They are still recorded on the player (the
  // switch watchdog counts them as progress) and only this log is muted.
  LOG_WEBRTC_EVENTS: false,
  ZERO_BANDWIDTH_PROBE_INTERVAL_MS: 60000,
  AUDIO_ONLY_RECONNECT_DELAY_MS: 8000,
  AUDIO_ONLY_RECONNECT_MAX_ATTEMPTS: 2,
  UPGRADE_CONFIRM_COUNT: 1,
  // A single probe that collapses versus the previous one is normally the
  // handover/first-second of a network change, not a new steady state. Such a
  // sample is not counted toward a downgrade until the next probe confirms it.
  PROBE_SUDDEN_DROP_RATIO: 0.4,
  // Audio-only is the last rung, so leaving it is deliberately slow: stay for a
  // while, then require more than one good probe. Otherwise a single optimistic
  // probe flips audio -> 360p -> -2004 -> audio in a loop.
  AUDIO_ONLY_UPGRADE_CONFIRM_COUNT: 2,
  AUDIO_ONLY_UPGRADE_MIN_DWELL_MS: 15000,
  DOWNGRADE_CONFIRM_COUNT: 3,
  SEVERE_DOWNGRADE_CONFIRM_COUNT: 1,
  UPGRADE_PROBATION_MS: 15000,
  // A failed upgrade is retried with an increasing wait: 90 s, 3 min, 10 min.
  UPGRADE_FAILURE_BACKOFF_MS: [90000, 180000, 600000],
  // A video rung that stays up this long clears the failure counter.
  UPGRADE_FAILURE_RESET_MS: 60000,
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
  // A switch gets an undisturbed start, the way a manual quality pick does: the
  // bandwidth probe is an HTTP burst on the same link the new WebRTC connection
  // is handshaking on, and a freshly joined 720p subscriber is the most fragile
  // thing on that link. No ABR sampling at all for this long after a switch
  // begins, and again after it starts painting.
  SWITCH_PROBE_QUIET_MS: 8000,
  HEVC_BACKOFF_MS: 300000,
  NETWORK_ERROR_GRACE_MS: 60000,
  BITRATE_DOWN_FACTOR: 0.6,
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
  // battery: 1080p/1440p decode is the expensive part of playback, and the
  // bandwidth probe is a 120 KB burst the ABR does not need while saving power.
  LOW_POWER_MAX_QUALITY: 'standard',
  // A missing visibility event is caught by the monitor loop, but the interval
  // itself is throttled too, so the gap has to be wider than a couple of ticks.
  PAGE_SUSPEND_GAP_MS: 6000,
  // Short tab switches are not a suspension; below this the page is left alone.
  RESUME_MIN_HIDDEN_MS: 3000,
  RESUME_CHECK_DELAY_MS: 1500,
  RESUME_MEDIA_GRACE_MS: 4000,
  // Must cover RESUME_CHECK_DELAY_MS + RESUME_MEDIA_GRACE_MS: the freeze detector
  // must not turn a just-resumed player into a 360p drop before it is checked.
  RESUME_STALL_GRACE_MS: 8000,
  RESUME_REBUILD_COOLDOWN_MS: 15000,
  // A pause is only the viewer's when it follows a real input gesture; a
  // programmatic/autoplay/suspension pause must still be resumed on return.
  USER_PAUSE_INPUT_WINDOW_MS: 5000,
  // Bandwidth probing downloads static same-origin assets only. It is not tied
  // to H.264/HEVC codec choice; codec handling is done by playback errors.
  BANDWIDTH_TEST_URLS: [
    'NIOES8001.jpeg'
  ],
  DEFAULT_FALLBACK_STREAM: 'demo1-fwh_audio'
};

// Thresholds are keyed by the rung currently playing: `bottom` is the bandwidth
// required to leave audio-only, `economic` the bandwidth required to leave
// 360p, and so on. Each is a margin above the rung's nominal bitrate (see
// STREAM_PROFILE_TEMPLATE) and well above that rung's downgrade threshold, so a
// link that just dropped cannot immediately climb back.
const UPGRADE_THRESHOLDS_KBPS = {
  bottom: 1000,
  economic: 1200,
  standard: 2500,
  high: 3500
};

const DOWNGRADE_THRESHOLDS_KBPS = {
  bottom: 100,
  economic: 250,
  standard: 500,
  high: 1200,
  original: 2500
};

const QUALITY_ORDER = ['bottom', 'economic', 'standard', 'high', 'original'];

// Every judged downgrade (bandwidth probe, player error, heavy lag) lands here:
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
let playTimer = null;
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
  lastSwitchTime: 0,
  currentReceiveKbps: 0,
  probedBandwidthKbps: 0,
  inCooldown: false,
  isSwitching: false,
  consecutiveLowCount: 0,
  consecutiveProbeLowCount: 0,
  consecutiveProbeLowTarget: null,
  consecutiveHighCount: 0,
  lastProbeTime: 0,
  // A switch must not be measured while it is still settling; see
  // SWITCH_PROBE_QUIET_MS.
  probeQuietUntil: 0,
  lastProbeQuietLogTime: 0,
  lastBandwidthLogTime: 0,
  lastAbrProbeLogTime: 0,
  lastNetworkIssueLogTime: 0,
  lastNetworkIssueTime: 0,
  zeroBandwidthBackoffUntil: 0,
  probeInFlight: false,
  lastStallTime: 0,
  lastErrorTime: 0,
  lastErrorCode: null,
  lastUpgradeTime: 0,
  lastUpgradeFromStream: null,
  upgradeBackoffUntil: 0,
  upgradeFailureCount: 0,
  audioOnlySince: 0,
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

// Auto mode restarts on the rung the viewer was last watching so a shaky link
// does not push everybody back to 720p on every reload. The two extremes are
// excluded: 1440p is too heavy for a cold start and audio-only is only ever a
// reaction to a bad link. Only the ABR's own switches write this, so it never
// mirrors a manual pin.
const ABR_RESTART_QUALITY_COOKIE = 'phil_abr_restart_quality';
const ABR_RESTART_QUALITY_KEYS = ['economic', 'standard', 'high'];

function rememberAbrPlaybackQuality(streamName) {
    const key = getQualityKey(getStreamProfile(streamName));
    // A forced fall back to audio-only keeps the previous value, otherwise one
    // bad session would pin every later start to the default.
    if (ABR_RESTART_QUALITY_KEYS.indexOf(key) < 0) return;
    setCookie(ABR_RESTART_QUALITY_COOKIE, key, 30);
}

function savedAbrStartQuality() {
    const raw = (getCookie(ABR_RESTART_QUALITY_COOKIE) || '').trim().toLowerCase();
    const key = getQualityKey(raw);
    return ABR_RESTART_QUALITY_KEYS.indexOf(key) >= 0 ? key : null;
}

function getPreviousQualityStreamName(profileOrIndex) {
    const profile = typeof profileOrIndex === 'number' ? STREAM_LADDER[profileOrIndex] : profileOrIndex;
    const rank = getQualityRank(profile);
    for (let i = rank - 1; i >= 0; i--) {
        const stream = getPreferredStreamForQuality(QUALITY_ORDER[i]);
        if (stream) return stream;
    }
    return CONFIG.DEFAULT_FALLBACK_STREAM;
}

// A judged downgrade goes all the way down: 1440p, 1080p and 720p all land on
// 360p. The probe decides whether to drop, not how far: landing on the safe rung
// gets the picture back in one switch instead of stalling again on an
// intermediate rung a moment later. 360p has nothing below it but audio-only, so
// a video rung never jumps straight to audio. If 360p is missing from the
// ladder, keep the nearest lower video rung rather than falling to audio.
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

function getNextQualityStreamName(profileOrIndex, options = {}) {
    const profile = typeof profileOrIndex === 'number' ? STREAM_LADDER[profileOrIndex] : profileOrIndex;
    const rank = getQualityRank(profile);
    for (let i = rank + 1; i < QUALITY_ORDER.length; i++) {
        const stream = getPreferredStreamForQuality(QUALITY_ORDER[i], options);
        if (stream) return stream;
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
        logAbrProbeProgress(`[ABR] HEVC standard is in backoff until ${new Date(ABRState.hevcBackoffUntil).toISOString()}`);
    }
    return active;
}

function markNetworkIssue(reason) {
    ABRState.lastNetworkIssueTime = Date.now();
    const now = Date.now();
    if (now - ABRState.lastNetworkIssueLogTime >= CONFIG.ABR_PROBE_LOG_INTERVAL_MS) {
        ABRState.lastNetworkIssueLogTime = now;
        console.warn(`[ABR] Network issue suspected: ${reason}`);
    }
}

function isNetworkSuspectForHevcFailure() {
    const now = Date.now();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    if (ABRState.lastNetworkIssueTime && now - ABRState.lastNetworkIssueTime < CONFIG.NETWORK_ERROR_GRACE_MS) return true;
    if (ABRState.lastStallTime && now - ABRState.lastStallTime < CONFIG.NETWORK_ERROR_GRACE_MS) return true;
    if (ABRState.probedBandwidthKbps > 0 && ABRState.probedBandwidthKbps < UPGRADE_THRESHOLDS_KBPS.standard) return true;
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

function checkCooldown() {
    const now = Date.now();
    if (now - ABRState.lastSwitchTime < CONFIG.ABR_SWITCH_COOLDOWN_MS) {
        return true;
    }
    return false;
}

// A switch must be allowed to settle exactly like a manual quality pick: the
// ABR keeps its hands off the link while the new player handshakes, otherwise
// its own probe competes with the connection it is trying to measure.
function pauseAbrBandwidthProbe(reason, durationMs) {
    const ms = Math.max(0, Number(durationMs) || CONFIG.SWITCH_PROBE_QUIET_MS);
    const until = Date.now() + ms;
    if (until > ABRState.probeQuietUntil) ABRState.probeQuietUntil = until;
    const now = Date.now();
    if (now - ABRState.lastProbeQuietLogTime >= CONFIG.ABR_PROBE_LOG_INTERVAL_MS) {
        ABRState.lastProbeQuietLogTime = now;
        console.log(`[BW] Bandwidth probe paused for ${Math.round(ms / 1000)}s (${reason}).`);
    }
}

function abrProbePaused(now = Date.now()) {
    return now < ABRState.probeQuietUntil;
}

function selectBestStreamBelow(kbps) {
    return selectBestStreamByBitrate(kbps);
}

function selectBestStreamByBitrate(kbps) {
    let key = 'original';
    if (kbps < DOWNGRADE_THRESHOLDS_KBPS.economic) key = 'bottom';
    else if (kbps < DOWNGRADE_THRESHOLDS_KBPS.standard) key = 'economic';
    else if (kbps < DOWNGRADE_THRESHOLDS_KBPS.high) key = 'standard';
    else if (kbps < DOWNGRADE_THRESHOLDS_KBPS.original) key = 'high';

    let rank = QUALITY_ORDER.indexOf(key);
    while (rank >= 0) {
        const stream = getPreferredStreamForQuality(QUALITY_ORDER[rank]);
        if (stream) return stream;
        rank--;
    }
    return CONFIG.DEFAULT_FALLBACK_STREAM;
}

function selectDowngradeStreamForCurrent(kbps) {
    const currentIndex = getCurrentStreamIndex();
    if (currentIndex <= 0) return null;

    const currentProfile = STREAM_LADDER[currentIndex];
    const threshold = DOWNGRADE_THRESHOLDS_KBPS[getQualityKey(currentProfile)];
    const shouldDowngrade = threshold && kbps < threshold;

    if (!shouldDowngrade) return null;

    // The probe decides whether to downgrade; the landing is always the safe
    // rung (1440p/1080p/720p -> 360p, 360p -> audio) regardless of how far the
    // measured bandwidth sits below the threshold.
    return getDowngradeTargetStreamName(currentProfile)
        || getPreviousQualityStreamName(currentProfile);
}

function shouldRollbackUpgrade() {
    return ABRState.lastUpgradeFromStream
        && Date.now() - ABRState.lastUpgradeTime <= CONFIG.UPGRADE_PROBATION_MS;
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

// A rung that just plays without failing is proof the link recovered. In
// audio-only there is no video rung to hold, so measure stability from the
// moment we entered it: failures recorded on 3G must not keep upgrades paused
// for minutes after the link has already moved to 4G.
function maybeResetUpgradeFailure(now) {
    if (ABRState.upgradeFailureCount <= 0) return;
    const currentProfile = getStreamProfile(ABRState.currentStream);
    const stableSince = getQualityRank(currentProfile) > 0
        ? ABRState.lastSwitchTime
        : ABRState.audioOnlySince;
    if (!stableSince) return;
    if (now - stableSince >= CONFIG.UPGRADE_FAILURE_RESET_MS) {
        resetUpgradeFailureState();
    }
}

// Leaving audio-only needs both a dwell time and more than one good probe.
function audioOnlyUpgradeAllowed(now) {
    if (!ABRState.audioOnlySince) return true;
    return now - ABRState.audioOnlySince >= CONFIG.AUDIO_ONLY_UPGRADE_MIN_DWELL_MS;
}

function clearUpgradeProbeState() {
    ABRState.consecutiveHighCount = 0;
    ABRState.consecutiveProbeLowCount = 0;
    ABRState.consecutiveProbeLowTarget = null;
    // Keep probedBandwidthKbps: the first sample after a switch is compared
    // with it by the sudden-drop guard, and the probe is paused across the
    // switch anyway, so the previous value is still the best baseline.
}

function resetAbrCounters() {
    ABRState.consecutiveLowCount = 0;
    ABRState.consecutiveProbeLowCount = 0;
    ABRState.consecutiveProbeLowTarget = null;
    ABRState.consecutiveHighCount = 0;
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
        source: localAudioOnlySourceStream || ABRState.currentStream || 'unknown'
    };
}

function setVideoPlaybackVisible(visible) {
    const el = document.getElementById('tx-player');
    if (!el) return;
    el.style.display = visible ? '' : 'none';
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
    ABRState.lastSwitchTime = Date.now();
    clearUpgradeProbeState();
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

function hideAutoplayBlockedPrompt() {
    const prompt = document.getElementById('autoplay-blocked');
    if (!prompt) return;
    prompt.hidden = true;
    const button = prompt.querySelector('button');
    if (button) button.onclick = null;
}

function showAutoplayBlockedPrompt(player) {
    if (tcplayer !== player || player.__abrAutoplayBlocked) return;
    if (ABRState.currentStreamHasPlayed) return;
    player.__abrAutoplayBlocked = true;
    clearSwitchWatchdog();
    ABRState.isSwitching = false;
    console.warn('[Player] Safari/browser requires a tap to start playback.');
    const prompt = document.getElementById('autoplay-blocked');
    if (prompt) {
        const button = prompt.querySelector('button');
        if (button) {
            button.onclick = function () {
                // Keep play() in the tap handler. An awaited URL request would
                // lose Safari's user gesture before the media element starts.
                if (tcplayer !== player) return;
                try {
                    const result = player.play && player.play();
                    if (typeof armPlayResultTimer === 'function') armPlayResultTimer();
                    if (result && typeof result.catch === 'function') {
                        result.catch(err => {
                            if (tcplayer === player) {
                                console.warn(`[Player] tap to play rejected: ${err && err.message || err}`);
                            }
                        });
                    }
                } catch (err) {
                    console.warn(`[Player] tap to play failed: ${err && err.message || err}`);
                }
            };
        }
        prompt.hidden = false;
    }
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
        showAutoplayBlockedPrompt(player);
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
    if (!framesMoved && !bytesMoved) return;
    if (Number.isFinite(frames)) player.__abrLastVideoFrames = frames;
    if (Number.isFinite(bytes)) player.__abrLastVideoBytes = bytes;
    player.__abrLastVideoAt = Date.now();
}

function mediaStallMs(player) {
    const last = player && Number(player.__abrLastVideoAt);
    if (!last) return 0;
    return Date.now() - last;
}

function downgradeForHeavyLag(stalledMs, detail) {
    const player = tcplayer;
    if (!autoSelectActive || ABRState.isSwitching || ABRState.userPaused) return false;
    if (!player || !ABRState.currentStreamHasPlayed || player.__abrMediaStallHandled) return false;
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
    const stalledUrl = currentWebrtcUrl;
    performDowngrade(`Stall > ${CONFIG.STALL_THRESHOLD_MS}ms (${reason})`, false, 0, target, { emergency: true });
    if (typeof ApiPostPlayLag === 'function') ApiPostPlayLag(stalledUrl, stalledMs);
    return ABRState.isSwitching;
}

function maybeDowngradeForMediaStall() {
    const player = tcplayer;
    if (!player) return false;
    const now = Date.now();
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
    performDowngrade(`low power cap (${reason})`, false, 0, targetStream, { emergency: true });
    return true;
}

function setLowPowerMode(active, reason) {
    if (ABRState.lowPowerMode === active) return;
    ABRState.lowPowerMode = active;
    if (active) {
        ABRState.consecutiveHighCount = 0;
        console.warn(`[Power] Low power mode ON (${reason}); ABR mode pauses the bandwidth probe and caps playback at 720p (manual picks are not capped).`);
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
        }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('pagehide', function () { recordPageHidden('pagehide'); });
            window.addEventListener('pageshow', function (event) {
                if (event && event.persisted) handlePageResume('pageshow(persisted)');
                else if (isPageVisible()) handlePageResume('pageshow');
            });
        }
        // Distinguishes a viewer's own pause from the pause a suspended page
        // gets: only a recent pointer/key/touch input counts as intent.
        ['pointerdown', 'keydown', 'touchstart'].forEach(function (evt) {
            if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
                document.addEventListener(evt, function () {
                    ABRState.lastUserInputAt = Date.now();
                }, { passive: true });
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
    console.log(`[Power] Page hidden (${reason}); stream=${ABRState.currentStream || '-'}, switching=${ABRState.isSwitching ? 'yes' : 'no'}.`);
}

function handlePageResume(reason, hiddenForOverride) {
    if (!isPageVisible()) return;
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
    pauseAbrBandwidthProbe('page resume');
    if (!tcplayer) return;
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

function checkPlaybackAfterResume(seq, hiddenFor) {
    if (seq !== ABRState.resumeSeq) return;
    if (!isPageVisible()) return;
    const player = tcplayer;
    if (!player) return;
    if (player.__abrAutoplayBlocked) return;
    if (ABRState.isSwitching) return;
    if (typeof player.paused === 'function' && player.paused()) {
        if (ABRState.userPaused) {
            console.log('[Power] Page resumed while the viewer had paused playback; leaving it paused.');
            return;
        }
        console.warn('[Power] Player is paused after the page resumed; resuming playback.');
        forcePlayerPlayback(player);
    }
    if (isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl)) {
        // No video counters to judge; a dead audio track surfaces as a player
        // error and goes through scheduleAudioOnlyReconnect().
        return;
    }
    const snapshot = {
        frames: Number(player.__abrLastVideoFrames) || 0,
        bytes: Number(player.__abrLastVideoBytes) || 0
    };
    if (snapshot.frames <= 0 && snapshot.bytes <= 0) {
        console.log('[Power] No video counters to compare after resume; leaving the player as it is.');
        return;
    }
    const generation = playerGeneration;
    resumeVerifyTimer = setTimeout(function () {
        resumeVerifyTimer = null;
        if (generation !== playerGeneration || tcplayer !== player || seq !== ABRState.resumeSeq) return;
        if (!isPageVisible() || ABRState.isSwitching) return;
        const frames = Number(player.__abrLastVideoFrames) || 0;
        const bytes = Number(player.__abrLastVideoBytes) || 0;
        if (frames > snapshot.frames || bytes > snapshot.bytes) {
            console.log(`[Power] Video is flowing again after resume (frames ${frames}, bytes ${bytes}).`);
            return;
        }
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
        if (switchType === 'upgrade' && ABRState.lastUpgradeFromStream) {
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
            performDowngrade(reason, false, 0, stallTarget, { emergency: true });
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

function maybeDowngradeByBandwidth(kbps, source, previousKbps = 0) {
    const currentIndex = getCurrentStreamIndex();
    if (currentIndex <= 0) {
        ABRState.consecutiveProbeLowCount = 0;
        return false;
    }

    const currentProfile = STREAM_LADDER[currentIndex];
    const currentQuality = getQualityKey(currentProfile);
    const threshold = DOWNGRADE_THRESHOLDS_KBPS[currentQuality];
    const targetStream = selectDowngradeStreamForCurrent(kbps);
    const targetIndex = STREAM_LADDER.findIndex(s => s.name === targetStream);
    if (targetIndex >= 0 && targetIndex < currentIndex) {
        const currentRank = getQualityRank(STREAM_LADDER[currentIndex]);
        const targetRank = getQualityRank(STREAM_LADDER[targetIndex]);
        const confirmCount = targetRank >= 0 && targetRank <= currentRank - 2
            ? CONFIG.SEVERE_DOWNGRADE_CONFIRM_COUNT
            : CONFIG.DOWNGRADE_CONFIRM_COUNT;
        // A network handover often produces one collapsed probe before the new
        // link settles. Do not let that single sample drop a rung; the next
        // sample at the same level starts (and confirms) the downgrade.
        if (previousKbps > 0
            && kbps < previousKbps * CONFIG.PROBE_SUDDEN_DROP_RATIO
            && ABRState.consecutiveProbeLowCount === 0) {
            ABRState.consecutiveProbeLowTarget = null;
            console.log(`[ABR] Ignoring sudden drop ${kbps} kbps (previous ${previousKbps} kbps); waiting for the next probe to confirm.`);
            return false;
        }
        if (ABRState.consecutiveProbeLowTarget !== targetStream) {
            ABRState.consecutiveProbeLowCount = 0;
            ABRState.consecutiveProbeLowTarget = targetStream;
        }
        ABRState.consecutiveProbeLowCount++;
        ABRState.consecutiveHighCount = 0;
        markNetworkIssue(`${source} low: ${kbps} kbps < ${threshold} kbps threshold for ${currentQuality}`);
        logAbrProbeProgress(`[ABR] Downgrade probe low x${ABRState.consecutiveProbeLowCount}/${confirmCount}: ${kbps} kbps < ${threshold} kbps threshold (${currentQuality}) via ${source} -> ${targetStream}`);
        if (ABRState.consecutiveProbeLowCount >= confirmCount) {
            performDowngrade(`${source} low: ${kbps} kbps < ${threshold} kbps threshold (${currentQuality}) -> ${targetStream}`, false, kbps);
            ABRState.consecutiveProbeLowCount = 0;
            ABRState.consecutiveProbeLowTarget = null;
        }
        return true;
    }

    ABRState.consecutiveProbeLowCount = 0;
    ABRState.consecutiveProbeLowTarget = null;
    return false;
}

async function probeAvailableBandwidth() {
    const urls = resolveBandwidthTestUrls();

    for (const baseUrl of urls) {
        const separator = baseUrl.includes('?') ? '&' : '?';
        const probeUrl = `${baseUrl}${separator}_probe=${Date.now()}`;
        const rawKbps = await probeBandwidth(probeUrl);
        const kbps = rawKbps === null ? null : parseFloat(rawKbps);
        if (kbps > 0) {
            ABRState.probedBandwidthKbps = kbps;
            ABRState.lastProbeTime = Date.now();
            ABRState.zeroBandwidthBackoffUntil = 0;
            logBandwidthProbeResult(kbps, baseUrl);
            return kbps;
        }
        console.warn(`[BW] probe source unavailable, trying fallback if configured: ${baseUrl}`);
    }

    ABRState.lastProbeTime = Date.now();
    markNetworkIssue('bandwidth probe unavailable');
    console.warn('[BW] All bandwidth probe sources unavailable; keep current stream.');
    return null;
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

function logBandwidthProbeResult(kbps, baseUrl) {
    const now = Date.now();
    if (now - ABRState.lastBandwidthLogTime < CONFIG.BANDWIDTH_LOG_INTERVAL_MS) return;
    ABRState.lastBandwidthLogTime = now;
    console.log(`[BW] Available bandwidth probe result: ${kbps} kbps`);
}

function logAbrProbeProgress(message) {
    const now = Date.now();
    if (now - ABRState.lastAbrProbeLogTime < CONFIG.ABR_PROBE_LOG_INTERVAL_MS) return;
    ABRState.lastAbrProbeLogTime = now;
    console.log(message);
}

function resolveBandwidthTestUrls() {
    const configured = Array.isArray(CONFIG.BANDWIDTH_TEST_URLS)
        ? CONFIG.BANDWIDTH_TEST_URLS
        : [CONFIG.BANDWIDTH_TEST_URL].filter(Boolean);
    const urls = [];
    const add = value => {
        if (!value) return;
        try {
            const resolved = new URL(value, window.location.href).href;
            if (!urls.includes(resolved)) urls.push(resolved);
        } catch (e) {}
    };

    configured.forEach(add);
    return urls;
}

function playbackHealthyForUpgrade() {
    const now = Date.now();
    const audioOnly = isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl);
    if (!audioOnly && ABRState.lastStallTime && now - ABRState.lastStallTime < CONFIG.UPGRADE_PROBATION_MS) return false;
    if (!audioOnly && ABRState.lastErrorTime && now - ABRState.lastErrorTime < CONFIG.UPGRADE_PROBATION_MS) return false;
    return true;
}

async function maybeProbeAndUpgrade() {
    if (!autoSelectActive || ABRState.isSwitching || ABRState.probeInFlight) return;
    if (!playbackHealthyForUpgrade()) {
        ABRState.consecutiveHighCount = 0;
        return;
    }
    if (ABRState.lowPowerMode) {
        // Saving power: no probe burst and no climb while the battery is low.
        // Stall/error paths still downgrade without a probe.
        logAbrProbeProgress('[BW] Probe paused while low power mode is on.');
        ABRState.consecutiveHighCount = 0;
        return;
    }

    const currentIndex = getCurrentStreamIndex();
    if (currentIndex < 0) {
        ABRState.consecutiveHighCount = 0;
        return;
    }

    const now = Date.now();
    const currentProfile = STREAM_LADDER[currentIndex];
    maybeResetUpgradeFailure(now);
    // A switch is left alone for SWITCH_PROBE_QUIET_MS, exactly like a manual
    // quality pick: measuring the link while the new player handshakes only
    // steals bandwidth from the connection that is still starting.
    if (abrProbePaused(now)) {
        logAbrProbeProgress(`[BW] Probe paused after a switch; ${Math.ceil((ABRState.probeQuietUntil - now) / 1000)}s left.`);
        return;
    }
    if (now < ABRState.zeroBandwidthBackoffUntil) {
        console.log(`[BW] Skip probe after 0 kbps result until ${new Date(ABRState.zeroBandwidthBackoffUntil).toISOString()}`);
        return;
    }
    const audioOnly = isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl);
    // Nothing to downgrade below audio-only, so keep the link quiet while the
    // upgrade dwell or the failure backoff is still running.
    if (audioOnly) {
        if (now < ABRState.upgradeBackoffUntil) return;
        if (!audioOnlyUpgradeAllowed(now)) return;
    }
    if (now - ABRState.lastProbeTime < CONFIG.UPGRADE_PROBE_INTERVAL_MS) return;
    // Do not even start a probe whose result the cooldown would throw away.
    if (!audioOnly && checkCooldown()) {
        resetAbrCounters();
        return;
    }

    let kbps = null;
    const previousKbps = ABRState.probedBandwidthKbps;
    const probePlayer = tcplayer;
    const probeStream = ABRState.currentStream;
    ABRState.probeInFlight = true;
    try {
        kbps = await probeAvailableBandwidth();
    } finally {
        ABRState.probeInFlight = false;
    }
    if (tcplayer !== probePlayer || ABRState.currentStream !== probeStream || ABRState.isSwitching) return;
    if (kbps === null || kbps <= 0) return;

    if (!audioOnly && checkCooldown()) {
        resetAbrCounters();
        return;
    }

    if (maybeDowngradeByBandwidth(kbps, 'bandwidth probe', previousKbps)) {
        return;
    }

    // Downgrades stay available while upgrades are paused; only the climb back
    // up waits for the failure backoff to expire.
    if (Date.now() < ABRState.upgradeBackoffUntil) {
        if (ABRState.consecutiveHighCount > 0) {
            console.log(`[ABR] Upgrade paused until ${new Date(ABRState.upgradeBackoffUntil).toISOString()} after ${ABRState.upgradeFailureCount} failure(s).`);
        }
        ABRState.consecutiveHighCount = 0;
        return;
    }

    if (getQualityRank(currentProfile) >= QUALITY_ORDER.length - 1) {
        ABRState.consecutiveHighCount = 0;
        return;
    }

    const threshold = UPGRADE_THRESHOLDS_KBPS[getQualityKey(currentProfile)];
    if (!threshold) return;

    const nextStream = getNextQualityStreamName(currentProfile);
    if (!nextStream) return;

    const confirmCount = audioOnly
        ? CONFIG.AUDIO_ONLY_UPGRADE_CONFIRM_COUNT
        : CONFIG.UPGRADE_CONFIRM_COUNT;

    if (kbps >= threshold) {
        ABRState.consecutiveHighCount++;
        ABRState.consecutiveLowCount = 0;
        ABRState.consecutiveProbeLowCount = 0;
        logAbrProbeProgress(`[ABR] Upgrade probe good x${ABRState.consecutiveHighCount}/${confirmCount}: ${kbps} >= ${threshold} kbps`);
        if (ABRState.consecutiveHighCount >= confirmCount) {
            performUpgrade(nextStream, `probe bandwidth stable: ${kbps} >= ${threshold} kbps`);
        }
    } else {
        logAbrProbeProgress(`[ABR] Upgrade probe not enough: ${kbps} < ${threshold} kbps`);
        ABRState.consecutiveHighCount = 0;
    }
}


// A fatal player error drops a video rung, but it must use the same fixed
// landing point as a bandwidth downgrade: 1440p/1080p/720p -> 360p, and only
// 360p -> audio. A dead 1080p stream is not a reason to jump all the way to
// audio-only.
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

// `targetOverride` lets the caller name the landing (a stall goes straight to
// 360p); `options.emergency` skips the 50 s cooldown, because a picture that has
// already stopped cannot wait for the switch that created the window. Bandwidth
// and cooldown-driven downgrades keep the cooldown gate.
function performDowngrade(reason, force = false, measuredKbps = 0, targetOverride = null, options = {}) {
    if (!autoSelectActive) return;

    let targetStream = CONFIG.DEFAULT_FALLBACK_STREAM;

    if (force) {
        // A fatal player error means the current rung cannot hold on this link.
        // Record it so the ABR does not climb straight back into the same error,
        // but keep the normal rung-by-rung landing instead of forcing audio.
        markUpgradeFailure(reason);
        targetStream = getFatalDowngradeTarget() || CONFIG.DEFAULT_FALLBACK_STREAM;
        console.warn(`[ABR] DOWNGRADE triggered on fatal error! ${reason}. ${ABRState.currentStream} -> ${targetStream}`);
        ABRState.isSwitching = true;
        safeSwitchToStream(targetStream, 'downgrade');
        return;
    }

    if (ABRState.isSwitching) {
        console.warn(`[ABR] Ignored Downgrade (${reason}) because switching is in progress.`);
        return;
    }

    if (checkCooldown() && !options.emergency) {
        console.log(`[ABR] Downgrade ignored due to cooldown. Reason: ${reason}`);
        return;
    }

    const currentIndex = getCurrentStreamIndex();
    if (currentIndex <= 0) {
        ABRState.consecutiveLowCount = 0;
        return;
    }

    if (targetOverride) {
        // The caller knows the landing (a stall drops straight to 360p). A stall
        // during an upgrade probation is still the climb's fault, so it keeps
        // the failure backoff even though the landing is the safe rung.
        if (shouldRollbackUpgrade()) markUpgradeFailure(`rollback during probation: ${reason}`);
        targetStream = targetOverride;
    } else if (shouldRollbackUpgrade()) {
        targetStream = ABRState.lastUpgradeFromStream;
        markUpgradeFailure(`rollback during probation: ${reason}`);
        console.warn(`[ABR] rollback upgrade during probation. Backoff until ${new Date(ABRState.upgradeBackoffUntil).toISOString()}`);
    } else if (measuredKbps > 0) {
        targetStream = selectDowngradeStreamForCurrent(measuredKbps) || getDowngradeTargetStreamName(currentIndex) || getPreviousQualityStreamName(currentIndex);
    } else {
        targetStream = getDowngradeTargetStreamName(currentIndex) || getPreviousQualityStreamName(currentIndex);
    }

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
    const audioOnly = isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl);
    if (!audioOnly && checkCooldown()) {
        console.log(`[ABR] Upgrade ignored due to cooldown. Reason: ${reason}`);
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
    if (targetStream && targetIndex >= 0 && targetRank === currentRank + 1) {
        console.log(`[ABR] UPGRADE triggered! Reason: ${reason}. ${ABRState.currentStream} -> ${targetStream}`);
        ABRState.isSwitching = true;
        ABRState.lastUpgradeFromStream = ABRState.currentStream;
        ABRState.lastUpgradeTime = Date.now();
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

function destroyPlayer() {
  hideAutoplayBlockedPrompt();
  if (monitorTimer) { clearInterval(monitorTimer); monitorTimer = null; }
  if (playTimer) { clearInterval(playTimer); playTimer = null; }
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
  try { if (tcplayer && tcplayer.dispose) tcplayer.dispose(); } catch(e){}
  tcplayer = null;
  try { if (typeof PpcdnPlayer !== 'undefined' && PpcdnPlayer && typeof PpcdnPlayer.destroy === 'function') PpcdnPlayer.destroy(); } catch(e){}
  cleanupPlayerDom();
}

function attachPlayer(options) {
  playerGeneration += 1;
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
  localAudioOnlyMode = audioOnly;
  localAudioOnlySourceStream = audioOnly ? (options.audioOnlySourceStream || getBareStreamNameFromUrl(options.source) || null) : null;
  // Freshly entering audio-only (or reconnecting it) restarts the upgrade dwell.
  ABRState.audioOnlySince = audioOnly ? Date.now() : 0;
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
      receiveAudio: true,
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
  const attachAt = Date.now();
  // Media-stall bookkeeping for this player instance (see
  // maybeDowngradeForMediaStall): `__abrLastVideoAt` only moves when the
  // cumulative counters prove new frames arrived.
  player.__abrMediaSeen = false;
  player.__abrMediaStallHandled = false;
  player.__abrBufferingSince = 0;
  player.__abrLastStatsAt = 0;
  player.__abrLastVideoAt = 0;
  player.__abrLastVideoBytes = 0;
  player.__abrLastVideoFrames = 0;
  armSwitchWatchdog(player, superviseInitialStart ? 'initial_start' : undefined);
  // A freshly attached player (initial start or an ABR switch) owns the link
  // for the next few seconds; keep the bandwidth probe out of it.
  pauseAbrBandwidthProbe(`player attached for ${ABRState.currentStream || 'start'}`);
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
      if (d.code === 1009 && !player.__abrBufferingSince) {
          player.__abrBufferingSince = Date.now();
      } else if (d.code === 1010 && player.__abrBufferingSince) {
          const stalledMs = Date.now() - player.__abrBufferingSince;
          player.__abrBufferingSince = 0;
          downgradeForHeavyLag(stalledMs, 'buffering');
      }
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
      const vBitrate = (data.video && data.video.bitrate) ? parseInt(data.video.bitrate / 1000) : 0;
      ABRState.currentReceiveKbps = vBitrate; 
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
      
      if (typeof onPlayStats === 'function') onPlayStats(data);
    } catch(e){}
  };
  tcplayer.on('webrtcstats', playerHandlers.webrtcstats);

  const commonEvents = ['loadstart','error','playing','play','pause','ended'];
  commonEvents.forEach(function(evt){
    const handler = async function(event){
        // Ignore events emitted by a player a newer switch already replaced.
        if (tcplayer !== player) return;
        if (evt === 'play') {
          ABRState.userPaused = false;
          startPlayTime = Date.now();
        } else if (evt === 'pause') {
          // Only a pause right after a real input is the viewer's own: Safari
          // pauses media while suspending the page and may deliver that pause
          // before the visibility event, so "page looks visible" is not enough.
          if (isPageVisible() && !ABRState.isSwitching
              && Date.now() - (Number(ABRState.lastUserInputAt) || 0) < CONFIG.USER_PAUSE_INPUT_WINDOW_MS) {
              ABRState.userPaused = true;
              console.log('[Power] Playback paused by the viewer.');
          }
        } else if (evt === 'playing') {
          player.__abrAutoplayBlocked = false;
          hideAutoplayBlockedPrompt();
          ABRState.userPaused = false;
          if (!ABRState.currentStreamHasPlayed) player.__abrBufferingSince = 0;
          clearSwitchWatchdog();
          resetSwitchStallState(null);
          // Playback started: give the new stream an undisturbed window before
          // the ABR measures the link again.
          pauseAbrBandwidthProbe(`playback of ${ABRState.currentStream || 'stream'} started`);
          const runtimeAudioOnly = audioOnly || localAudioOnlyMode || isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl);
          if (!runtimeAudioOnly) {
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
          if (diffMs >= 50) {
              ApiPostStartPlay(currentWebrtcUrl, true, "ok", diffMs, diffFromLastPlay, supportsHEVC());
          }
          startPlayTimeLast = new Date();
          
          if (playTimer) clearInterval(playTimer);
          playTimer = setInterval(() => {
              ApiPostEndPlay(currentWebrtcUrl, 6000);
          }, 6000);

          ABRState.isSwitching = false;
          ABRState.consecutiveHighCount = 0;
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
            // Whatever comes next (retry, fallback, downgrade), it needs the
            // link quiet: no ABR probe while the player is being rebuilt.
            pauseAbrBandwidthProbe(`player error ${errCode}`);
            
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

    resetAbrCounters();
    
    monitorTimer = setInterval(async () => {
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

        // Heavy lag first: it is an emergency and must not wait for the switch
        // cooldown or a probe. A stream that stopped delivering video lands on
        // 360p here even when the SDK never reported a buffer stall.
        if (maybeDowngradeForMediaStall()) return;

        // Re-apply the ABR-only battery ceiling: a low-battery event during a
        // switch (or before the player attached) has no rung to cap yet.
        if (enforceLowPowerQualityCap('monitor tick')) return;

        const audioOnly = isAudioOnlyStream(ABRState.currentStream, currentWebrtcUrl);
        if (!audioOnly && checkCooldown()) {
            resetAbrCounters();
            return;
        }

        const currentIndex = getCurrentStreamIndex();
        if (currentIndex < 0) return;

        await maybeProbeAndUpgrade();
    }, CONFIG.MONITOR_INTERVAL_MS);
}

async function safeSwitchToStream(streamKey, switchType = 'manual') {
  const switchGen = playerGeneration;
  const targetAudioOnlyByName = isAudioOnlyStream(streamKey, '');
  const playbackStreamKey = targetAudioOnlyByName ? getAudioOnlyPlaybackStreamName(streamKey) : streamKey;
  // The ABR must not sample the link while this switch is settling.
  pauseAbrBandwidthProbe(`switch to ${streamKey}`);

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
      ABRState.isSwitching = false;
      return;
  }
  if (typeof getBareStreamNameFromUrl === 'function') {
      const urlStream = getBareStreamNameFromUrl(url);
      if (urlStream && urlStream !== playbackStreamKey) {
          console.warn(`[Switch] Refuse mismatched URL. requested=${playbackStreamKey}, logical=${streamKey}, urlStream=${urlStream}`);
          ABRState.isSwitching = false;
          return;
      }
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

  const sourceSuffix = playbackStreamKey !== streamKey ? ` via ${playbackStreamKey}` : '';
  console.log(`[Switch] Executing switch to: ${streamKey}${sourceSuffix}`);
  ABRState.currentStream = streamKey;
  ABRState.lastSwitchType = switchType;
  // Moving to a different rung gives it its own single same-rung error retry.
  if (ABRState.errorRetriedStream && ABRState.errorRetriedStream !== streamKey) {
      ABRState.errorRetriedStream = null;
  }
  resetSwitchStallState(streamKey);
  if (switchType === 'manual') resetUpgradeFailureState();
  rememberAbrPlaybackQuality(streamKey);
  currentWebrtcUrl = url;
  const webrtcInput = document.getElementById('webrtc');
  if (webrtcInput) webrtcInput.value = url;
  if (switchType !== 'audio_retry') {
      ABRState.lastSwitchTime = Date.now();
  }
  if (switchType !== 'upgrade') {
      ABRState.lastUpgradeFromStream = null;
      ABRState.lastUpgradeTime = 0;
  }
  clearUpgradeProbeState();
  setCookie('phil_stream_choice', streamKey, 1);
  setCookie('phil_stream_url', url, 1);

  if (typeof beginPlayAttempt === 'function') beginPlayAttempt('abr');
  attachPlayer({
      source: url,
      audioOnly: targetAudioOnly,
      audioOnlySourceStream: targetAudioOnly ? playbackStreamKey : ''
  });
  // The frozen cover stays up here on purpose: it is removed by the new
  // player's `playing` handler (or the guard/error path), not right after
  // attachPlayer(), which would reveal a still-empty player.
}

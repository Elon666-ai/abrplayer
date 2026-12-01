# Tencent 线路 ABR 切换算法（当前实现）

> 适用代码：`abrplayer/js/v3/abrplayer.js`（`SCRIPT_VERSION = v1.5.2`）、
> `abrplayer/js/v3/main.js` 的起播/选档部分，对应提交 `9e99a59`。
>
> 本文以代码为准。改动阈值、确认次数或决策顺序后，请同步更新本文和
> `abrplayer/abrplayer-readme.md` 的「ABR 阈值」一节。

## 0. 范围与事实来源

- 只覆盖 **tencent（TCPlayer / WebRTC）** 线路。`cdn=ppcdn` 的换层由
  `js/ppcdn/pplayer-sdk.js` 里的 SDK 客户端 ABR 完成，见
  `abrplayer-readme.md` 的「ppcdn 线路 ABR」。
- 代码**没有**读取 `navigator.connection` / `effectiveType`，也没有 3G/4G
  分支。所谓「3G 下」的差异只来自带宽探针的读数。
- 决策只使用**最新一次探针样本**：没有滑动窗口、EWMA、中位数或历史平滑。
  日志里出现的 `median` 属于 ppcdn SDK，不是本线路。
- `ABRState.currentReceiveKbps`（WebRTC `webrtcstats` 里的 video bitrate）
  只记录、不参与任何判定；`BITRATE_DOWN_FACTOR` 也没有被使用。
- 服务端不做播放端 ABR，也不会下发档位建议。

## 1. 文件与职责

| 文件 | 职责 |
| --- | --- |
| `abrplayer/js/v3/abrplayer.js` | 状态机、阈值、探针调度、升降档判定、切流执行、卡顿/错误处理 |
| `abrplayer/js/v3/utils.js` | `probeBandwidth()`：真正执行测速的 HTTP 请求 |
| `abrplayer/js/v3/main.js` | 起播入口 `startSiteAbr()`、档位记忆、URL 获取、页面事件 |
| `abrplayer/index.html` | 加载顺序必须是 `utils.js` → `abrplayer.js` → `main.js`（全局函数依赖） |
| `abrplayer/js/ppcdn/pplayer-sdk.js` | ppcdn 线路的 ABR，与本算法无关 |

## 2. 档位模型

### 2.1 逻辑档位

`STREAM_PROFILE_TEMPLATE`（`abrplayer.js:102`）定义五个逻辑档，
`QUALITY_ORDER = ['bottom', 'economic', 'standard', 'high', 'original']`。

| rank | key | 流名（`{base}`=`demo1-fwh` 为例） | 标称码率 | 画质 |
| --- | --- | --- | --- | --- |
| 0 | `bottom` | `demo1-fwh_audio` | 128 kbps (Opus) | Audio only |
| 1 | `economic` | `demo1-fwh_economic` | 400 kbps | 360p |
| 2 | `standard` | `demo1-fwh_standard` | 1000 kbps | 720p |
| 3 | `high` | `demo1-fwh_high` | 2000 kbps | 1080p |
| 4 | `original` | `demo1-fwh` | 4000 kbps | 1440p |

说明：

- 标称码率只用于展示/命名，**不参与判定**；判定只认下面的阈值和探针读数。
- 梯子由 `setStreamLadder()` / `buildStreamLadder()` 按当前 site + view 的
  `pageStreamNames` 过滤生成，每个档 `online: true`。正常情况下四个视频档都存在。
- `window.__useLegacyStreamNames` 为真时流名会从 `demo1_fwh_*` 形式转成
  `demo1-fwh_*`（`legacyStreamName()`），但档位与阈值不变。
- `getPreferredStreamForQuality('standard')` 显式优先 H.264 的 `standard`。
  当前模板里没有 `standard_hevc`，所以 `standard_hevc` 相关分支（HEVC 回退、
  `HEVC_BACKOFF_MS`）在本部署里是**潜伏代码**，一般不会触发。

### 2.2 audio-only 的真实播放源

`bottom` 是逻辑档位，`getAudioOnlyPlaybackStreamName()` 会把它的播放地址
解析成 **720p（standard）流**，再用 `receiveVideo: false` 只收音频：

```text
逻辑档位 bottom (demo1-fwh_audio)
    └─ 实际播放 demo1-fwh_standard，receiveVideo=false, receiveAudio=true
```

所以切到 audio-only 时日志会同时出现：

```text
[Switch] Executing switch to: demo1-fwh_audio via demo1-fwh_standard
[Player] playing stream=demo1-fwh_audio, source=demo1-fwh_standard, quality=bottom, ... resolution=audio-only
```

`isAudioOnlyStream()` 以逻辑档 `bottom` 或名字里含 `_audio`/`audio` 判定。
另有 `enterLocalAudioOnlyMode()`（只关视频轨、不换流）的实现，但当前没有调用点，
实际 audio-only 都走 `safeSwitchToStream()` 的真实切流。

## 3. 参数

### 3.1 `CONFIG`（`abrplayer.js:1`，只列与决策/时序相关的项）

| 参数 | 值 | 作用 |
| --- | --- | --- |
| `ABR_SWITCH_COOLDOWN_MS` | 50000 | 切流后的冷却期；冷却内**不探针、不切流**（audio-only 除外） |
| `MONITOR_INTERVAL_MS` | 2000 | 监控循环间隔 |
| `UPGRADE_PROBE_INTERVAL_MS` | 12000 | 两次探针的最小间隔 |
| `BANDWIDTH_LOG_INTERVAL_MS` | 60000 | `[BW]` 结果日志节流 |
| `ABR_PROBE_LOG_INTERVAL_MS` | 60000 | `[ABR]` 进度日志节流（`DOWNGRADE/UPGRADE triggered` 不受限） |
| `UPGRADE_CONFIRM_COUNT` | 1 | 升档所需样本数 |
| `PROBE_SUDDEN_DROP_RATIO` | 0.4 | 新样本低于上一样本的 40% 时视为切网瞬态，不计入降档确认（见 §6.3） |
| `AUDIO_ONLY_UPGRADE_CONFIRM_COUNT` | 2 | 从 audio-only 升回视频所需的连续好样本数 |
| `AUDIO_ONLY_UPGRADE_MIN_DWELL_MS` | 15000 | 进入 audio-only 后至少停留多久才考虑升档 |
| `DOWNGRADE_CONFIRM_COUNT` | 3 | 跨 1 档降级（360p→audio）所需连续样本数 |
| `SEVERE_DOWNGRADE_CONFIRM_COUNT` | 1 | 跨 2 档及以上降级所需样本数（视频档都一降到底到 360p，只有 360p→audio 例外）|
| `UPGRADE_PROBATION_MS` | 15000 | 升档观察期；期内异常则回滚 |
| `UPGRADE_FAILURE_BACKOFF_MS` | `[90000, 180000, 600000]` | 升档失败后的禁升时长，按连续失败次数递增（见 §7.2） |
| `UPGRADE_FAILURE_RESET_MS` | 60000 | 视频档稳定播放该时长后清零失败计数 |
| `SWITCH_START_TIMEOUT_MS` | 15000 | ABR 切流的观察窗：无任何进展才重连同档，有进展则延长一窗（见 §8.5） |
| `SWITCH_PLAY_RETRY_GRACE_MS` | 10000 | 连接已出媒体但未起播时，补一次 `play()` 后再等的时长（见 §8.5） |
| `SWITCH_PROBE_QUIET_MS` | 8000 | 切流开始后（以及起播后）暂停带宽探针的静默窗，保证切换过程不被采集流量打断（见 §5.2、§8.5） |
| `NETWORK_ERROR_GRACE_MS` | 60000 | HEVC 失败是否归因于网络的宽限窗口 |
| `HEVC_BACKOFF_MS` | 300000 | HEVC 回 H.264 后的回避时长（潜伏路径） |
| `STALL_THRESHOLD_MS` | 5000 | 卡顿判定阈值：缓冲卡顿与「视频帧停止增长」共用 |
| `MEDIA_STALL_STATS_FRESH_MS` | 10000 | 判定「视频帧停止增长」时，要求 `webrtcstats` 仍在持续上报的窗口；后台标签页会节流 stats（v1.0.32） |
| `AUDIO_ONLY_RECONNECT_DELAY_MS` | 8000 | audio-only 致命错误后的重连延迟（见 §8.3） |
| `AUDIO_ONLY_RECONNECT_MAX_ATTEMPTS` | 2 | audio-only 重连次数上限（同上） |
| `BANDWIDTH_TEST_URLS` | `['NIOES8001.jpeg']` | 探针资源（同源静态文件） |

以下参数存在但**不参与判定**：`BITRATE_DOWN_FACTOR`（0.6）、
`ZERO_BANDWIDTH_PROBE_INTERVAL_MS`（60 s，见 §13）。

### 3.2 阈值

```js
const UPGRADE_THRESHOLDS_KBPS = {   // 当前档 → 下一档 需要达到
  bottom: 1000,
  economic: 1200,
  standard: 2500,
  high: 3500
};

const DOWNGRADE_THRESHOLDS_KBPS = { // 当前档 低于该值才考虑降档
  bottom: 100,     // bottom 是兜底档，不会再降
  economic: 250,
  standard: 500,
  high: 1200,
  original: 2500
};
```

### 3.3 `ABRState` 关键字段

| 字段 | 含义 |
| --- | --- |
| `currentStream` | 当前逻辑流名（可能是 audio 逻辑档） |
| `lastSwitchTime` | 上次切流完成时间；`checkCooldown()` 用 |
| `lastProbeTime` | 上次探针（成功或失败）结束时间 |
| `probeQuietUntil` | 切流/起播静默窗截止时间；窗口内不发探针（`SWITCH_PROBE_QUIET_MS`） |
| `probeInFlight` | 防止探针并发 |
| `isSwitching` | 切流进行中；为真时监控循环/探针全部跳过 |
| `consecutiveProbeLowCount` / `consecutiveProbeLowTarget` | 连续低带宽计数，**只对同一目标流**累计 |
| `consecutiveHighCount` | 升档样本计数 |
| `probedBandwidthKbps` | 最近一次有效探针结果（仅记录/HEVC 判断用） |
| `lastStallTime` / `lastErrorTime` | 最近卡顿/错误；用于 15 s 健康窗 |
| `lastUpgradeFromStream` / `lastUpgradeTime` | 升档回滚依据 |
| `upgradeBackoffUntil` | 禁升截止时间（回滚/致命错误/切流超时都会设置） |
| `upgradeFailureCount` | 连续升档失败次数，决定退避时长 |
| `audioOnlySince` | 进入 audio-only 的时间；升档 dwell 用 |
| `zeroBandwidthBackoffUntil` | 预留字段，当前从未被设为未来时间 |

## 4. 起播

入口：`main.js:startSiteAbr()`（`main.js:1098`）。

1. `beginPlayAttempt()`、拉 StatAPI 配置、检测 HEVC 能力。
2. `setStreamLadder(pageSiteName, ...)` 生成五档梯子。
3. `autoSelectActive = true`。
4. 覆盖 `phil_quality_choice = 'auto'`（这是页面档位下拉的 cookie）。
5. **`ABRState.lastSwitchTime = Date.now()`** —— 起播即进入 50 s 冷却。
6. 读取「上次 ABR 实际播放档位」并选起播流，见 §4.1。
7. 通过 `getWebrtcUrlForLevel()` / `getWebrtcUrl()` 取地址，
   `attachPlayer()` 建播放器。
8. `startMonitorLoop()` 启动 2 s 监控循环。

### 4.1 起播档位记忆

相关函数：`savedAbrStartQuality()` / `rememberAbrPlaybackQuality()`
（`abrplayer.js:270-282`）。

- cookie：`phil_abr_restart_quality`，有效期 30 天。
- 只有 ABR 自己的切流（`safeSwitchToStream()`）会写入，且只写
  `economic` / `standard` / `high`。
- 切到 `bottom`（audio-only）或 `original`（1440p）时
  **不写**，保留上一个视频档。
- 起播规则（`main.js:pickInitialAutoStream`，`main.js:908`）：

| 保存值 | 起播 |
| --- | --- |
| `economic` | 360p |
| `standard` / 无 / 非法 | **720p（默认）** |
| `high` | 1080p |
| 该档在当前梯子里不可用 | 720p |

梯子连 `standard` 都不可用时，`pickInitialAutoStream()` 依次回退
`original` → `high` → `economic` → `CONFIG.DEFAULT_FALLBACK_STREAM`。

日志：

```text
[Init] selected site=..., view=..., quality=auto, restartQuality=standard, stream=..._standard
```

### 4.2 起播后的 50 秒

`lastSwitchTime` 被设为起播时刻，因此**视频档在前 50 s 内不会探针、不会切流**
（`startMonitorLoop` 在冷却期直接 return，连探针都不发）。audio-only 不受冷却限制。
这是“3G 上起播后近一分钟才有反应”的直接原因。

此外还有一个更短的 `SWITCH_PROBE_QUIET_MS`（8 s）窗口：每次切流开始时、切流起播时、
播放器报错时都会重新计时，窗口内 `maybeProbeAndUpgrade()` 直接返回。它保证切换过程
（以及刚起播最脆弱的几秒）不会被探针流量打断，效果等同于手动切档时 ABR 完全不插手。

## 5. 周期决策

### 5.1 监控循环

`startMonitorLoop()`（`abrplayer.js:1795`）每 2 s 执行一次：

```text
if (!tcplayer || !autoSelectActive || !currentStream) return
if (isSwitching) return
if (!audioOnly && checkCooldown()) { resetAbrCounters(); return }
await maybeProbeAndUpgrade()
```

### 5.2 `maybeProbeAndUpgrade()`（`abrplayer.js:1186`）

```text
if (!autoSelectActive || isSwitching || probeInFlight) return
if (!playbackHealthyForUpgrade()) return          // 见 5.4
if (currentIndex < 0) return
maybeResetUpgradeFailure(now)                      // 稳定 60 s 后清零失败退避（见 7.2）
if (now < probeQuietUntil) return                  // 切流/起播后的 8 s 静默窗（见 8.5）
if (now < zeroBandwidthBackoffUntil) return       // 当前永不成立
if (audioOnly && now < upgradeBackoffUntil) return    // audio 档无更低的档，退避期内不探针
if (audioOnly && now - audioOnlySince < 15000) return // 刚从视频掉下来的 dwell
if (now - lastProbeTime < 12000) return
if (!audioOnly && checkCooldown()) return          // 冷却期内不发探针（结果会被丢弃）
previousKbps = probedBandwidthKbps
kbps = await probeAvailableBandwidth()
if (!kbps) return                                  // 探针失败：保持当前档
if (!audioOnly && checkCooldown()) return          // 探针期间可能进入冷却
if (maybeDowngradeByBandwidth(kbps, previousKbps)) return  // 先降档（退避期内照样降）
if (now < upgradeBackoffUntil) return              // 升档退避：只挡升档
升档判定（见 §7）
```

要点：

- 降档判定优先于升档；
- 切流期间（`isSwitching`）和切流/起播后的 8 s 静默窗内**不采集带宽**：探针是 HTTP
  突发流量，会和正在握手的 WebRTC 连接抢同一条链路；
- 切流不再清零 `probedBandwidthKbps`，切流后的第一个样本仍可与切流前的值比较，
  §6.3 的瞬态保护继续有效；
- 探针失败（`null`/0）不会降档，只记录网络疑似问题，并保持当前档；
- 升档样本计数在每次低带宽降档样本、冷却重置时清零；
- 升档退避只影响升档，带宽探针和降档在退避期内仍然工作。

### 5.3 探针实现（`utils.js:probeBandwidth`，`utils.js:389`）

```text
url       = 同源 NIOES8001.jpeg?_probe=<timestamp>
cache     = 'no-store'
上限       = 122880 B（120 KB）
超时       = 5000 ms（AbortController）
计时       = 收到第 60 KB 起，到收满 120 KB 止（只取后半段）
结果       = 后半段字节 * 8 / 后半段耗时（kbps）
失败       = 读到 <1024 B 且异常 → null；否则按已收字节计
```

影响读数的细节：

1. **v1.0.24 起不再把建连/RTT 算进吞吐**：以前计时从 `fetch` 之前开始，
   DNS/TCP/TLS/TTFB 全在分母里，一条 6 Mbps 的链路会读成 3 Mbps、一条
   1.2 Mbps 的链路会读成 0.78 Mbps；
2. 只取后半段，同时跳过 TCP 慢启动；
3. 探针与正在播放的流共用同一条链路，读数仍是**残余带宽**；
4. 只测一次，没有重复/取中位数；单样本仍有方差，由 §6.3 的瞬态过滤兜底。

`probeAvailableBandwidth()`（`abrplayer.js:1024`）成功时更新
`probedBandwidthKbps`、`lastProbeTime`；失败时也会更新 `lastProbeTime`，
因此下一次尝试仍在 12 s 后（所谓 0 kbps 退避当前未启用）。

同样的链路，v1.0.24 的读数会比旧版**偏高**（尤其高带宽、高 RTT 的链路）。
阈值仍按原表校准；升/降档是否合适要以新日志为准。

### 5.4 健康门 `playbackHealthyForUpgrade()`（`abrplayer.js:1178`）

返回 `false`（即**本次不跑探针**）的条件：

- 非 audio-only 且最近 15 s 内卡顿过（`lastStallTime`）；
- 非 audio-only 且最近 15 s 内报过错（`lastErrorTime`）。

audio-only 会跳过卡顿/错误两条检查，因此从 audio 恢复视频比在视频档之间调整更快。
升档退避 `upgradeBackoffUntil` 不在这里判断，而是在 §5.2 的降档之后单独拦截，
这样退避期内仍可继续降档。

## 6. 降档

### 6.1 触发条件

`maybeDowngradeByBandwidth()`（`abrplayer.js:975`）：

- 当前档是 `bottom` → 不降；
- 当前档阈值 `DOWNGRADE_THRESHOLDS_KBPS[currentKey]` 存在且 `kbps < 阈值`；
- 计算出的目标档必须**低于**当前档；
- 若本样本相对上一样本突然塌陷（`kbps < 上一样本 × 0.4`），视为切网瞬态，
  不计入确认（见 §6.3）。

### 6.2 目标选择（一降到底：视频档都落到 360p）

`selectDowngradeStreamForCurrent()`（`abrplayer.js:467`）→
`getDowngradeTargetStreamName()`（`abrplayer.js:300`）：

| 当前档 | 降级目标 | 跨度 |
| --- | --- | --- |
| `original`（1440p） | `economic`（360p） | 3 档 |
| `high`（1080p） | `economic`（360p） | 2 档 |
| `standard`（720p） | `economic`（360p） | 1 档（视频档不直接跳 audio） |
| `economic`（360p） | `bottom`（audio-only） | 1 档 |
| `bottom` | 不降 | — |

- 探针只决定“要不要降”，不再通过 `selectBestStreamByBitrate()` 决定落点：
  只要触发降级，落点就是上表固定的那一档，与读数低到什么程度无关。
- 视频档**一降到底**到 360p（v1.0.34）：1440p / 1080p / 720p 同一落点，
  一次切流把画面拿回来，不在 720p 这种中间档再停一次、等第二个 12 s 样本。
- 视频档不会直接跳到 audio-only：audio-only 只由 360p 继续降（带宽、卡顿或致命错误）
  进入，更高视频档的致命错误也按固定落点下降。
- 目标档不可用时向下找最近的可用视频档；连 360p 都没有时才交给调用方的兜底。
- 例：1440p 在 219 kbps 下落 360p；720p 在 219 kbps 下也落 360p。

### 6.3 确认次数

在 `maybeDowngradeByBandwidth()` 内：

```text
gap = currentRank - targetRank
confirmCount = (gap >= 2) ? 1 : 3
```

- 每次低带宽样本 `consecutiveProbeLowCount++`；
- **目标流改变则计数清零**（`consecutiveProbeLowTarget`）；
- 达到确认次数才调用 `performDowngrade(..., measuredKbps)`。

切网/换基站会先给出一个塌陷样本（例如 3313 → 787.8）。这类样本不计入确认：

```text
if (上一样本 P > 0 && 本样本 K < P * 0.4 && 当前无正在确认的低带宽样本)
    记录 "Ignoring sudden drop K kbps (previous P kbps)"，本样本不计
```

下一个仍在低水平的样本才开始 x1。代价是最坏情况多等一个 12 s 探针周期；
好处是单个坏样本不会让 1080p 直接掉到 360p。

于是跨 2–3 档（1440p/1080p → 360p）实际需要“塌陷样本 + 1 个确认样本”
（约 12 s 后降档），跨 1 档（720p → 360p、360p → audio）需要
“塌陷样本 + 3 个确认样本”（约 36–48 s）。

日志（进度日志受 60 s 节流，最终触发日志不受限）：

```text
[ABR] Downgrade probe low x3/3: 219.2 kbps < 500 kbps threshold (standard) via bandwidth probe -> ..._economic
[ABR] DOWNGRADE triggered! Reason: ... demo1-fwh_standard -> demo1-fwh_economic
```

### 6.4 执行 `performDowngrade()`（`abrplayer.js:1328`）

```text
if (!autoSelectActive) return
if (force) {                                    // 致命错误
    target = 升级观察期内的 lastUpgradeFromStream，否则固定落点
    markUpgradeFailure(reason)                  // 禁升退避，见 §7.2
    isSwitching = true; safeSwitchToStream(target); return   // 忽略冷却
}
if (isSwitching) return
if (checkCooldown() && !options.emergency) { log "Downgrade ignored due to cooldown"; return }
if (currentIndex <= 0) return

if (targetOverride) {                                                               // 卡顿：直接 360p
    target = targetOverride
    if (升级后 15 s 内) markUpgradeFailure('rollback')
}
else if (升级后 15 s 内) { target = lastUpgradeFromStream; markUpgradeFailure('rollback') }
else if (measuredKbps > 0) target = selectDowngradeStreamForCurrent(measuredKbps)   // 固定落点
else target = getDowngradeTargetStreamName(currentIndex)

只有 targetRank < currentRank 才真正切流
```

两条非带宽调用路径：

- **卡顿**：`performDowngrade(reason, false, 0, getStallDowngradeTarget(), { emergency: true })`
  ——目标由调用方指定。auto 模式下 1440p/1080p/720p 的 Heavy lag 都**直接落到 360p**
  （`economic`），与带宽降级的落点相同；只有 360p 自身卡顿时才按固定落点落到
  audio-only，视频档不会直接跳 audio。`options.emergency` 跳过 50 s 冷却：画面已经停了，
  等冷却结束只会先等到 `-2004`。手动档不会走到这里（`performDowngrade` 首行要求
  `autoSelectActive`）；
- **致命错误**：`performDowngrade(reason, true)` → 观察期内回到升级前的档位，
  否则按 §6.2 的固定落点（1440p/1080p/720p→360p、360p→audio）；
  同时记录一次升档失败并进入退避，忽略冷却。v1.0.25 起不再直接强制落到 audio-only。
  进入这条降档之前，若该档自本次切换起还没出过画，先用同一档位重试一次（§8.2）。

### 6.5 两条降档路径不对称

| 路径 | 目标 | 确认 | 冷却 |
| --- | --- | --- | --- |
| 探针低带宽 | 一降到底（1440/1080/720→360，360→audio） | 1440/1080 1 样本；720/360 3 样本 | 受 50 s 冷却 |
| 卡顿 >5 s（1009/1010） | **直接落到 360p**（1440/1080/720 同一落点；360→audio） | 1 次 | 受 50 s 冷却 |
| 视频帧停止增长（v1.0.32） | **直接落到 360p**（同卡顿落点） | 帧计数连续 5 s 不增长 | **不受**冷却（`emergency`） |
| 切流连续两窗无媒体（v1.0.32） | **直接落到 360p**（同卡顿落点） | 看门狗两个观察窗 | **不受**冷却（`emergency`） |
| 致命错误 | 先同档重试 1 次（该档本次切换后还没出过画时）；仍失败才回到观察期内升级前档位，否则同样的固定落点（只有 360p 会落到 audio） | 1 次 | **不受**冷却，并触发升档退避 |

## 7. 升档

`performUpgrade()`（`abrplayer.js:1387`），由 `maybeProbeAndUpgrade()` 在降档判定
返回 false 后调用。

条件：

1. 当前不在切流；
2. 非 audio-only 时不在 50 s 冷却内（audio-only 跳过）；
3. `playbackHealthyForUpgrade()` 为真；
4. 不在升档退避期（`upgradeBackoffUntil`，见 §7.2）；
5. 当前不是最高档；
6. 目标必须正好是 `currentRank + 1`（一次只上一档）；
7. `kbps >= UPGRADE_THRESHOLDS_KBPS[currentKey]`，且满足确认样本数：
   普通升档 1 个；从 audio-only 升档 2 个，且已停留 ≥ 15 s（见 §7.1）.

升档阈值（当前档 → 下一档）：

| 当前 | 需要 | 目标 |
| --- | --- | --- |
| bottom（audio） | ≥ 1000 | economic（360p） |
| economic（360p） | ≥ 1200 | standard（720p） |
| standard（720p） | ≥ 2500 | high（1080p） |
| high（1080p） | ≥ 3500 | original（1440p） |

v1.0.24 没有动这张表。之前 audio → 360p 看起来被 1000 kbps 卡住，是因为探针
把建连/RTT 算进了分母（§5.3）：同一条 Slow 4G 链路真实约 1.2 Mbps，旧探针只
读出 785 kbps。现在修的是测量本身：

- 3G（真实约 250–400 kbps）依旧升不上去；
- Slow 4G 现在能读到 1 Mbps 以上，按原门槛回到 360p；
- 读数整体偏高后，个别档位若升得过急，由 §7.2 的退避和 §8.5 的看门狗回退。

日志：

```text
[ABR] Upgrade probe good x1/1: 3338.2 >= 2500 kbps
[ABR] UPGRADE triggered! Reason: probe bandwidth stable: 3338.2 >= 2500 kbps. ..._standard -> ..._high
[ABR] Upgrade probe good x2/2: 1400 >= 1000 kbps            // 从 audio-only 升档需要 2 个样本
[ABR] Upgrade probe not enough: 785.5 < 1000 kbps           // 不足时
[ABR] Upgrade paused until ...2026-... after 1 failure(s).  // 退避期内
```

### 7.1 audio-only 的升档门

- 每次 `attachPlayer()` 进入 audio-only 都会重置 `audioOnlySince`（audio 重连也算）；
- 15 s 内不探针、不升档，避免刚掉到 audio 就被上一次的好读数拉回视频；
- 15 s 后仍需 **2 个**连续好样本（间隔 12 s），即至少约 15–27 s 才会尝试升回 360p；
- 升档失败（切流超时、致命错误）会回到原档位并进入 §7.2 的退避，不会反复抖动；
  从 audio-only 升档失败时原档位就是 audio。

### 7.2 升档失败退避

`markUpgradeFailure()` 在以下情况被调用：

- 致命播放错误触发的降档（§8.2）；
- 15 s 观察期内的回滚；
- ABR 切流 15 s 没起播被中止（§8.5）。

退避时长按连续失败次数递增：

| 连续失败 | 禁升时长 |
| --- | --- |
| 1 | 90 s |
| 2 | 180 s |
| 3+ | 600 s |

- 退避只挡升档；探针和降档照常工作；
- 视频档稳定播放 ≥ 60 s 后，失败计数清零（`UPGRADE_FAILURE_RESET_MS`）；
- **audio-only 稳定播放 ≥ 60 s 也会清零**（从 `audioOnlySince` 起算）：audio 档没有
  视频可播，不能靠“视频档健康”证明链路恢复；否则 3G 阶段记录的失败会让切到
  Slow 4G 后的升档被禁到 10 分钟（`maybeResetUpgradeFailure()`）；
- 手动选择档位时也会清零。

这条规则针对的是网络在档位边界反复抖动：一次升级失败后不再立刻重试，
链路真正变好（读数持续高于阈值）才重新尝试。

## 8. 非带宽触发的切换

### 8.1 卡顿（Heavy lag）

卡顿有两条触发路径，落点相同（`getStallDowngradeTarget()`）：1440p / 1080p / 720p
一律**直接落到 360p**（`economic`），只有 360p 自身卡顿才按固定落点落到 audio-only，
视频档不会直接跳 audio。

**路径一：SDK 的缓冲事件**（`attachPlayer()` 的 `debug` 处理，`abrplayer.js:1581`）

- `code 1009`（PLAY_WAIT_BEGIN）记录开始时间，`code 1010`（PLAY_WAIT_STOP）计算缓冲时长；
- `> STALL_THRESHOLD_MS (5000)`：
  - `lastStallTime = now`，`markNetworkIssue()`；
  - `performDowngrade('Stall > 5000ms', false, 0, getStallDowngradeTarget())`；
  - 上报 `ApiPostPlayLag`。
- 这条路径仍受 50 s 冷却限制：冷却内只记录 `[Stall]` 和
  `[ABR] Downgrade ignored due to cooldown`。

**路径二：视频帧停了，但 SDK 没有报 1009/1010**（v1.0.32，`maybeDowngradeForMediaStall()`）

上游 `stream-empty` 时 SDK 往往算不出帧率（`framesDecodedPerSecond` / `framesPerSecond`
为 `undefined`），因而不发 1009，只在连续 10 个零码率样本后发 `1006 stream-empty`
并自行重连；画面停在最后一帧。`webrtcstats` 仍每秒上报（`bitrate` 为 0），因此改用
**累计帧计数**判断：`framesReceived`（缺失时退回 `framesDecoded`）连续
`STALL_THRESHOLD_MS` 没有增长，并且同时满足下面全部条件，就按同一落点降档：

- 该播放器实例已经出过画（`currentStreamHasPlayed`），且收到过视频数据（`__abrMediaSeen`）；
- 页面可见（`document.visibilityState !== 'hidden'`）：后台标签会节流 `webrtcstats`，
  没有新 stats 不等于没有画面；
- 播放器没有被暂停（`player.paused()` 为假）；
- 最近 `MEDIA_STALL_STATS_FRESH_MS`（10 s）内还有 stats 上报；否则交给 SDK 自己的
  重连 / `-2004` 错误链处理，不在这里猜；
- 当前不是 audio-only；
- 每个播放器实例只降一次（`__abrMediaStallHandled`），避免降档请求被忽略时每 2 s 重试。

这条路径**不受 50 s 冷却限制**（`performDowngrade(..., { emergency: true })`）：
画面已经停了，等冷却结束只会让 `-2004` 先到。日志为
`[Stall] Heavy lag detected: no video data for Nms (stream)`。

两条路径都只在 auto 模式生效：手动播放时 `autoSelectActive = false`，
`performDowngrade()` 首行直接返回，只有 `[Stall]` 日志。

### 8.2 致命播放错误

`isFatalPlayerError()`：`[14, 1001, 1002, -2001, -2004, -2005]`。

处理顺序（`error` 事件，`abrplayer.js:1723`）：

1. 记录 `lastErrorTime` / `lastErrorCode`；
2. 若当前是 audio-only：
   - 不视为普通降档（下面没有更低的档），记录日志、清理错误 UI、
     `isSwitching = false`；
   - 调度 8 s 后重连（最多 2 次）；若音频仍在出流，`webrtcstats` 会取消重连
     （§8.3）；
3. 非 audio-only：
   - **该档自本次切换起还没出过画**（`currentStreamHasPlayed = false`，每次
     `attachPlayer()` 都会把它置为 false，`playing` 再置回 true）→
     `retrySameRungAfterError()`：用同一档位重新切一次（`switchType = 'error_retry'`），
     不记升档失败、不降档，等同于用户再点一次同一清晰度。每档只保留一次这样的
     重试（`errorRetriedStream`）；成功后 `playing` 会清掉标记，该档将来还能再用一次。
     正在升级途中（`lastUpgradeFromStream` 非空）不走这条路，交给下面的回滚；
   - `-2004` 且当前是下划线旧流名 → 尝试 legacy 流名；
   - HEVC 档且判定为网络问题 → 降到上一档（潜伏路径）；
   - HEVC 解码类错误 → 回 H.264 standard（潜伏路径）；
   - 其余 → `performDowngrade(..., force=true)`：15 s 观察期内回到升级前的档位，
     否则按固定落点下降（1440p/1080p/720p→360p，只有 360p 落到 audio-only）；
     同时 `markUpgradeFailure()` 进入升档退避（§7.2）。

`-2004` 是 TXLivePlayer 的 `PLAY_ERR_SERVER_DISCONNECT`：服务器 / WebRTC 连接断开，
并且在 `connectRetryCount` 次自动重连（间隔 `connectRetryDelay`，每次 `connectTimeout`）
全部耗尽后才上报。它**不是**地址无效——地址 / 签名问题表现为 `-2002`（拉流失败）或
`-2003`（播放失败），`-2001` 是浏览器不支持。因此本页 `webrtcConfig` 保留 SDK 自己的
重试预算（`connectTimeout 5 s`、`connectRetryDelay 1 s`、`connectRetryCount 3`），
不再压到 1 次：旧值在链路刚好恢复时约 11 s 就放弃，而同一时刻手动重选档位 2 s 就能连上。

这条错误路径**不再调用 `cleanupPlayerDom()`**：旧连接统一由
`attachPlayer() → destroyPlayer()` 按「解绑事件 → dispose WebRTC provider →
清除 DOM」的顺序拆除，与手动选档完全一致，避免旧连接还没停止就开始建立新连接。

### 8.3 audio-only 重连

audio-only 是最后一档，播放器若在 audio-only 上致命错误（如 `-2004`），不会
再降档，所以错误处理会调用 `scheduleAudioOnlyReconnect()`（`abrplayer.js:953`）
安排 8 s 后重连，最多 2 次：

```text
[ABR] Ignored player error -2004 on audio-only fallback stream; scheduling a reconnect.
[ABR] Audio-only reconnect scheduled in 8000ms. Reason: Player Error Code: -2004
[ABR] Reconnecting audio-only stream after player error. stream=..._audio
```

- 若音频其实仍在出流，`webrtcstats` 收到活跃音频后会清掉待执行的重连并把
  尝试次数归零，因此正常会话不会被反复重连打断；
- 连续 2 次重连仍失败后放弃，日志为
  `Audio-only reconnect skipped after 2 failed attempts. Waiting for bandwidth recovery.`，
  等探针持续 ≥1000 kbps（且经过 dwell/双样本）再升回视频档（§7.1）；
- 切回任一视频档时 `audioOnlyReconnectAttempts` 归零。

另外，所有播放器事件（`playing`/`error`/`debug`/`webrtcstats`）都会先校验
事件来自当前播放器实例（`tcplayer !== player` 直接丢弃），避免切换瞬间旧
播放器的事件被记到新流上——这正是 audio-only 刚起播就收到上一个流 `-2004`
时容易误判的原因。

### 8.4 旧流名回退

`fallbackUnderscoreToLegacy()`：当前流名含 `_` 时切换到 `legacyStreamName()` 形式，
主要针对 `-2004` 与历史上 `demo1_fwh_*` / `demo1-fwh_*` 两种命名。

### 8.5 切流起播看门狗

`armSwitchWatchdog()`（`abrplayer.js:851`）只对 ABR 自己的切流
（`upgrade` / `downgrade` / `error_retry` / `legacy_fallback` / `hevc_fallback` / `audio_retry`）生效，
手动切台不设看门狗。它按「观察窗」工作，观察窗默认 15 s
（`SWITCH_START_TIMEOUT_MS`）：

1. 观察窗到期时，先看播放器是否**还有进展**：
   - `playerHasMedia()`（`abrplayer.js:724`）：`webrtcstats` 报告过视频字节/帧/码率，
     或 `readyState ≥ 2`、已解出画面；
   - `playerHasProgress()`（`abrplayer.js:737`）：`readyState ≥ 1`（已拿到元数据）
     或 `buffered()` 非空，说明链路仍在传输。
2. **有媒体但没起播**：补一次 `play()`，再用 `SWITCH_PLAY_RETRY_GRACE_MS`
   （10 s）等它出画；仍不出画才进入第 6 条。
3. **无媒体但有进展**：判定为慢连接，不换档，再给一个完整观察窗（15 s）。
4. **无媒体、但播放器仍在报 WebRTC 生命周期事件**（`1001`–`1008`，例如 `1005` 表示
   SDK 正在自行重连、`1007/1008` 表示拉流请求开始/成功）：同样再给一个完整观察窗，
   不重建播放器。重建会把 SDK 自己的重连循环清零，等于把它刚建立到一半的连接扔掉。
   逐条 `[WebRTC] event=...` 日志默认关闭（`CONFIG.LOG_WEBRTC_EVENTS = false`，v1.0.33），
   这些事件仍然记录在播放器实例上；只有看门狗延长观察窗时会在 `[ABR]` 行里带上最后一次事件码。
5. **完全无进展、且一整窗内没有任何生命周期事件**：以同一档位重新建连（相当于用户手动切档），
   不立即降档。
6. 同一档位连续两个观察窗都没起播：
   - 升档失败：回到升级前的档位并 `markUpgradeFailure()`（§7.2）；
   - 其它切流（ABR 发起的降级/回退）：若这两个窗口内**一帧媒体都没有**
     （`playerHasMedia()` 为假），说明这一档在当前链路根本拉不到数据，按卡顿落点
     **直接降到 360p**（`performDowngrade(..., { emergency: true })`，不受 50 s
     冷却限制），而不是留一个冻住的画面等 `-2004`；
   - 如果连接已经在出媒体、只是没起播（暂停、解码、元素状态问题），换档没有帮助，
     仍然停掉看门狗、复位 `isSwitching`，把结果交给播放器自己的 `error` 与播放结果计时器。
7. audio 档没有更低档：复位 `isSwitching` 并转入 §8.3 的 audio 重连（最多 2 次）。

要点：

- 弱网下一次合法建连可能接近 10 s，甚至超过 15 s；旧版在第一个 15 s 窗口就
  降档，于是 720p → 360p → audio 连环下跳，而每次下跳都会重置 embed 的 20 s
  结果计时器，父页面永远收不到失败，只能等 TCPlayer 自己报错；
- 现在慢连接优先「延长 / 重连同档」，只有真正没有数据才降档；
- 播放器自身的 WebRTC 重连也算进展：`webrtcConfig` 使用 SDK 默认重试预算
  （`connectTimeout 5 s`、`connectRetryDelay 1 s`、`connectRetryCount 3`）；
  `debug` 事件里收到 `1001`–`1008` 就记录到 `player.__abrLastConnectEventAt`，
  一整窗内还有这类事件时看门狗只延长、不重建。`-2004` 只有这些重试全部耗尽后才出现；
- 目标地址可直接对比：`safeSwitchToStream()` 打印 `[Switch] target URL: ...`，
  `startLevelStream()` 打印 `[Init] target URL: ...`；`describePlaybackUrlForLog()`
  只把 `txSecret` 之类的签名参数换成 `***`，保留 host / path / `txTime`。
  ABR 切流与手动选档必须解析出逐字相同的地址，否则会先命中 `Refuse mismatched URL`；
- 降档只发生在：带宽判定（§6）、致命错误（§8.2）、卡顿（§8.1）以及「切流连续两窗
  一帧媒体都没有」（上文第 6 条）。带宽/致命错误的落点仍由
  `getDowngradeTargetStreamName()` 决定（视频档一降到 360p，不会直接跳 audio）；
  卡顿与「两窗无媒体」直接落 360p，且不受冷却限制。看门狗不会因为「慢」而换档，
  只有在一个窗口内毫无数据时才会把档位往下推一次。
- 切流开始、起播、播放器报错都会重新计时 8 s 的探针静默窗（`probeQuietUntil`），
  切换过程本身不跑任何 ABR 带宽采集，效果等同于手动切档时 ABR 完全不插手。
- ABR 切流与手动选档走同一套前置步骤：`safeSwitchToStream()` 先打印并在必要时执行
  `[Init] Checking capabilities...`（`initStatApiConfig()` / `detectHevcCapability()`，
  启动后已缓存、立即返回），再解析地址、再 `attachPlayer()`；这两行日志因此不再是
  「手动路径专属」。
- 切流序号防竞态：`attachPlayer()` 每次都会递增 `playerGeneration`。`safeSwitchToStream()`
  在解析地址前后各检查一次，若期间已有更新的播放器（手动选档、换台、或更新的 ABR 切流）
  被挂上，就放弃这次切流，避免旧的异步切流把新播放器覆盖掉。
- 延长/补播时会把 embed 的播放结果计时器一起顺延，避免父页面在仍在建连时先收到
  `onError`。

日志：

```text
[ABR] Switch to ..._standard is still connecting after 15000 ms; extending the deadline.
[ABR] Switch to ..._standard is still connecting after 15000 ms (last WebRTC event 1005); extending the deadline.
[Switch] target URL: webrtc://<host>/live/..._standard?txSecret=***&txTime=<hex>
[ABR] Switch to ..._standard has media but is not playing; retrying playback.
[ABR] Switch to ..._standard did not start within 15000 ms; reconnecting the same rung.
[ABR] Stalled upgrade abandoned. ..._high -> ..._standard
[ABR] Switch to ..._standard is not starting; leaving the rung as it is.
[ABR] Switch to ..._standard never delivered media within 10000 ms; dropping to ..._economic.
[Stall] Heavy lag detected: no video data for 6000ms (..._high)
[ABR] Audio-only switch did not start within 15000 ms; scheduling a retry.
[BW] Bandwidth probe paused for 8s (switch to ..._standard).
[Switch] ..._standard superseded by a newer player while resolving the URL; aborting.
```

这样既不会在慢链路上误杀正在建连的播放器，也不会在真正卡死时一直停在冻结帧。

## 9. 时间参数与典型时序

| 时间点 | 事件 |
| --- | --- |
| 0 s | 起播（默认/记忆档位），`lastSwitchTime = now` |
| 0–50 s | 视频档冷却：不探针、不切流（卡顿降档也会被忽略） |
| 50 s | 冷却结束 |
| 50 s + 下一个 2 s tick | 第一次探针立即发出（`lastProbeTime=0`） |
| 之后 | 每 ≥12 s 一次探针（受健康门影响） |
| 降档 | 1440p/1080p 跨 2–3 档，1 个样本即执行（约 12 s）；720p→360p、360p→audio 跨 1 档，需 3 个样本（约 24–36 s） |
| 升一档 | 1 个达标样本 |
| 升档观察期 | 15 s；期内异常回滚并进入退避（90 s 起） |
| 切流未起播 | 15 s 观察窗：有进展或仍有 WebRTC 重连事件则延长/同档重连；连续两窗失败时升档回滚，其他切流在两窗内一帧媒体都没有则直接落 360p |
| 从 audio 升档 | 至少停留 15 s，且需 2 个达标样本（约 15–27 s） |

最坏情况：3G 起播 720p → 50 s 后才能开始降档；若期间卡顿，卡顿降档被冷却挡掉；
第一次探针读数偏低时要再攒 3 个样本（约 24–36 s）才会降到 360p（见 §12.1）。

## 10. 降档落点与升档条件

降档落点固定（视频档一降到底到 360p，360p 才到 audio），与探针读数无关；读数只
决定是否触发（当前档的降档阈值）：

| 当前档 | 降档阈值 | 降级落点 |
| --- | --- | --- |
| `original`（1440p） | < 2500 | `economic`（360p） |
| `high`（1080p） | < 1200 | `economic`（360p） |
| `standard`（720p） | < 500 | `economic`（360p） |
| `economic`（360p） | < 250 | `bottom`（audio-only） |
| `bottom` | — | 不降 |

升档仍是一档一档往回升：

| 当前 | 需要 | 目标 |
| --- | --- | --- |
| bottom（audio） | ≥ 1000 | economic（360p） |
| economic（360p） | ≥ 1200 | standard（720p） |
| standard（720p） | ≥ 2500 | high（1080p） |
| high（1080p） | ≥ 3500 | original（1440p） |

注意：

- 1440p 在 219 kbps 下直接降到 360p；
- 720p 在 219 kbps（或卡顿）下落到 360p，不会直接 audio；只有 360p 继续
  触发降档才进 audio；
- 720p → 360p、360p → audio 都只跨一档，需要 3 个连续样本；
- 切网时单个塌陷样本不计入降档确认（§6.3）；
- 从 audio 升回视频需要停留 15 s 且 2 个达标样本；
- 升档只升一档，且要健康、不在冷却/退避期。

## 11. 日志对照

| 日志 | 触发点 |
| --- | --- |
| `[Init] selected ... restartQuality=...` | `startSiteAbr()` 选定起播档 |
| `[BW] Available bandwidth probe result: N kbps` | 探针成功（60 s 节流） |
| `[ABR] Downgrade probe low xN/M: ...` | 低带宽样本累计（60 s 节流） |
| `[ABR] Ignoring sudden drop K kbps (previous P kbps)` | 切网瞬态样本，不计入降档确认 |
| `[ABR] DOWNGRADE triggered! ...` | 达到确认次数，执行降档 |
| `[ABR] Downgrade ignored due to cooldown` | 卡顿/探针降档撞上 50 s 冷却 |
| `[ABR] Upgrade probe good xN/1` / `not enough` | 升档样本结果（60 s 节流） |
| `[ABR] UPGRADE triggered! ...` | 执行升档 |
| `[ABR] Automatic upgrades paused for Ns after failure #N (...)` | 升档失败，进入退避 |
| `[ABR] Upgrade paused until ...` | 退避期内读数达标但被挡 |
| `[ABR] rollback upgrade during probation` | 升档 15 s 内异常回滚 |
| `[ABR] Switch to X is still connecting after N ms; extending the deadline.` | 切流有进展但未起播，延长一个观察窗 |
| `[ABR] Switch to X has media but is not playing; retrying playback.` | 已出媒体但未起播，补一次 `play()` |
| `[ABR] Switch to X did not start within N ms; reconnecting the same rung.` | 完全无进展，同档重建连 |
| `[ABR] Stalled upgrade abandoned. X -> Y` | 升档连续两窗未起播，回滚到升级前档位 |
| `[ABR] Switch to X is not starting; leaving the rung as it is.` | 降级/回退连续两窗未起播，但连接已出媒体（元素/解码问题），看门狗停手，交给播放器错误/结果计时器 |
| `[ABR] Switch to X never delivered media within N ms; dropping to Y.` | 降级/回退连续两窗一帧媒体都没有：按卡顿落点直接降 360p（不受 50 s 冷却限制） |
| `[BW] Bandwidth probe paused for 8s (...)` | 切流开始/起播/报错后的探针静默窗（60 s 节流） |
| `[Switch] X superseded by a newer player ...; aborting.` | 异步切流期间已有更新的播放器被挂上，放弃本次切流 |
| `[Init] Checking capabilities...` | 起播/手动选档/ABR 切流共用的前置日志（`initStatApiConfig` + `detectHevcCapability`） |
| `[ABR] Audio-only switch did not start ...` | audio 切流未起播，转重连 |
| `[Stall] Heavy lag detected: Nms` | 缓冲卡顿超 5 s（1009/1010） |
| `[Stall] Heavy lag detected: no video data for Nms (X)` | 视频帧停止增长，但 SDK 没报 1009/1010（v1.0.32） |
| `[Player Error] CODE:N` | 播放器错误 |
| `[ABR] Player error N on X before its first frame; retrying the same rung once.` | 切换后尚未出画就报错，同档重试一次 |
| `[Switch] Executing switch to: X via Y` | 真正开始切流（audio 时 `Y` 是 720p 源） |
| `[Player] playing stream=..., quality=..., level=...` | 新流起播，`isSwitching` 复位 |

### 11.1 一次真实的 3G 事件

v1.0.19 实测（720p 直接掉到 audio）：

```text
[Init] ... restartQuality=default(720p), stream=demo1-fwh_standard
[Player] playing ... quality=standard ... resolution=1280x720
[Stall] Heavy lag detected: 7994ms
[ABR] Downgrade ignored due to cooldown. Reason: Stall > 5000ms (7994ms)
[BW] Available bandwidth probe result: 219.2 kbps
[ABR] Downgrade probe low x1/1: 219.2 kbps < 500 kbps threshold (standard) ...
[ABR] DOWNGRADE triggered! ... demo1-fwh_standard -> demo1-fwh_audio
[Switch] Executing switch to: demo1-fwh_audio via demo1-fwh_standard
```

v1.0.20 起 720p 只降到 360p，同一场景预期为：

```text
[Init] ... restartQuality=default(720p), stream=demo1-fwh_standard
[Player] playing ... quality=standard ... resolution=1280x720
[Stall] Heavy lag detected: 7994ms
[ABR] Downgrade ignored due to cooldown. Reason: Stall > 5000ms (7994ms)
[BW] Available bandwidth probe result: 219.2 kbps
[ABR] Downgrade probe low x1/3: 219.2 kbps < 500 kbps threshold (standard) ...
[ABR] Downgrade probe low x3/3: 219.2 kbps < 500 kbps threshold (standard) ...
[ABR] DOWNGRADE triggered! ... demo1-fwh_standard -> demo1-fwh_economic
[Switch] Executing switch to: demo1-fwh_economic
```

解释：

1. 720p 起播即进入 50 s 冷却；
2. 8 s 卡顿想降档（720p → 360p），被冷却忽略；
3. 探针在链路被 720p 占满/刚卡完时读到 219.2 kbps；
4. 219.2 < 500（720p 的降档阈值）→ 触发降级，落点固定为 360p；
5. 720p → 360p 只跨 1 档，要攒满 3 个连续样本才切流（约 24–36 s）；
6. 若 360p 之后读数仍 < 250，再走 360p → audio（同样 3 个样本）。

## 12. 已知边界与调参注意

### 12.1 250 / 500 kbps 边界

- 降档阈值是硬边界：360p 低于 250 kbps、720p 低于 500 kbps 就触发降级。
  219 kbps 同时低于这两条线，所以从 720p 起播时一读到 219 就会进入
  “720p → 360p”的降级确认，而不是直接 audio。
- Chrome Slow 3G 预设约 500 kbps / 400 ms RTT。旧探针把 RTT 算进分母，在这条
  链路上只能读 350–420 kbps，720p 很容易被判为低于 500；v1.0.24 只统计后半段
  传输，同一条链路的读数接近真实值，降档不再被 RTT 放大。
- 720p → 360p 跨 1 档，需要 3 个连续样本；低带宽下每个样本间隔 ≥12 s，
  所以从读数偏低到真正切到 360p 约 24–36 s。

### 12.2 探针测量偏差

- v1.0.24 起只统计后半段（60 KB → 120 KB），不包含建连/RTT 与 TCP 慢启动；
- 与播放流共享带宽，读数是残值而非链路容量；
- 切流开始/起播后 8 s 内完全不采样（`SWITCH_PROBE_QUIET_MS`），避免探针流量和正在
  握手的连接抢同一条链路；
- 只取最新一个样本，无平滑；一次抖动仍可能跨越档位边界，由 §6.3 的瞬态过滤和
  §7.2 的退避兜底；
- 失败（读不到 1 KB）时完全保持当前档，不降档；
- 读数整体比旧版偏高，阈值表暂未重新标定，需要按新日志复核。

### 12.3 起播 50 s 锁定

- 视频档起播后 50 s 内不探针、不切流；
- 缓冲卡顿（1009/1010）降档同样受冷却限制；
- v1.0.32 起，两条「画面已经停了」的路径不受冷却限制：视频帧连续 5 s 不增长
  （`maybeDowngradeForMediaStall()`）和切流连续两窗一帧媒体都没有。两者都直接落 360p；
- audio-only 不受冷却限制，可以更快恢复。

### 12.4 升降档代价不对称

- 升档：1 个样本，一次一档；从 audio-only 升档需要 15 s dwell + 2 个样本；
- 降档一降到底：1440p / 1080p → 360p，1 个样本即执行（约 12 s）；
- 720p → 360p、360p → audio 只跨一档，需要 3 个连续样本（约 24–36 s）；
- 视频档不会在探针判定下直接跳 audio：720p 卡顿或低带宽都先落到 360p；
- 升档失败后按 90 s / 180 s / 600 s 递增退避，避免档位边界抖动。

### 12.5 日志节流

`[BW]` 与 `[ABR]` 进度日志各 60 s 一条；`x2/3`、`x3/3` 这类中间样本可能看不到。
最终 `DOWNGRADE/UPGRADE triggered` 和 `[Stall]` 不受节流。

### 12.6 切流卡死

`ABRState.isSwitching` 只在 `playing`、错误处理、播放器初始化失败或 URL 获取失败时
复位。若某次切流既没有 `playing` 也没有 `error`，监控循环会一直跳过
（`armPlayResultTimer` 只发 `onError` 事件，不复位该状态）。

v1.0.22 起由 §8.5 的看门狗兜底。v1.0.26 起看门狗改为「有进展就不换档」：
慢连接延长观察窗或按同档重建连。v1.0.27 起同一档位连续两窗都没起播时，只有升档会回滚；
ABR 发起的降级/回退不再继续向下换档，而是停掉看门狗、复位 `isSwitching`，把结果交给
播放器自己的 `error` / 播放结果计时器；切流开始、起播、报错后还有 8 s 的探针静默窗。
v1.0.32 起补充：如果这两窗内一帧媒体都没有，降级/回退会直接落到 360p（不受冷却限制）；
已经出过画的流若视频帧停止增长超过 5 s，也会由监控循环直接落 360p，不再等 `-2004`。

## 13. 未生效 / 死代码清单

| 项 | 状态 |
| --- | --- |
| `BITRATE_DOWN_FACTOR` | 仅声明，未使用 |
| `ABRState.currentReceiveKbps` | 只在 `webrtcstats` 里赋值，不参与判定 |
| `ABRState.consecutiveLowCount` | 只被清零，从未参与判定 |
| `ABRState.inCooldown` | 仅声明 |
| `ZERO_BANDWIDTH_PROBE_INTERVAL_MS` | 仅声明；`zeroBandwidthBackoffUntil` 从未被设为未来时间 |
| `preferHevcForStandardStream()` | 直接返回入参，空实现 |
| `enterLocalAudioOnlyMode()` | 无调用点（audio-only 走真实切流） |
| `STREAM_PROFILE_TEMPLATE.bitrate` | 仅展示用途，不参与判定 |
| `selectBestStreamByBitrate()` / `selectBestStreamBelow()` | 降档改为固定落点后已无调用点 |
| HEVC 回退分支 | 当前梯子无 `standard_hevc`，一般不触发 |

## 14. 相关文档状态

| 文档 | 状态 |
| --- | --- |
| 本文 | 当前实现（v1.5.2：仅把版本号升到 `v1.5.2`，代码与 v1.0.35 相同；v1.0.35：ppcdn SDK 同步上游 `57431b7`，SDK 内部 ABR 改为按 WebRTC 接收统计判定、降档跨两档并加入 audio-only 回退与 ICE/TCP 兜底，本线路代码未变；v1.0.34：降级一降到底，视频档都落 360p，只有 360p→audio；v1.0.33：`[WebRTC] event=` 日志默认关闭，生命周期事件仍算看门狗进展；v1.0.32：视频帧 5 s 不增长（无 1009/1010 时）也落 360p 且不受冷却，切流两窗无媒体时看门狗落 360p；v1.0.31：Heavy lag 落 360p，360p 才到 audio；v1.0.30：`-2004` 为 SDK 重试耗尽的服务器断开，重试预算恢复为 3 次，看门狗把生命周期事件算进展，切流打印脱敏地址；v1.0.29：首次出画前报错先同档重试，ABR 与手动共用前置步骤，切流序号防竞态，切流后 8 s 不采集带宽，致命错误按固定落点降档，探针按后半段测速且瞬态不降档，audio-only 门槛 1000 kbps，升档失败退避） |
| `abrplayer/abrplayer-readme.md`「ABR 阈值」 | 阈值摘要，与本文一致；细节以本文为准 |
| `doc/abrplayer-test-submission.md` §4/§6.3 | **已过时**：缺 `high`/`original` 阈值、缺严重降级 1 样本、缺 audio 跳过冷却 |
| `abrplayer/README.md` | **已作废**：描述 EWMA/滑动窗口/被动码率/30 s 冷却/五档含 HEVC，与当前代码不符 |
| `release/multipusher_v111/abrplayer/abrplayer-readme.md` | 发布包内的旧拷贝，不要作为参考 |
| `admin-web/README.md` | 声称可查看 ABR 阈值，实际页面未提供 |

## 15. 近期变更

| 提交 | 变更 |
| --- | --- |
| `v1.5.2` | 版本号升到 `v1.5.2`（`SCRIPT_VERSION` 与 `index.html` 的 `abrplayer.js?v=`），代码与 v1.0.35 相同 |
| `v1.0.35` | 同步 ppcdn SDK 到上游 pplayer `57431b7`（`abrplayer/js/ppcdn/pplayer-sdk.js`）：SDK 内部 ABR 改为按 WebRTC 接收统计（媒体 RTT、丢包、解码/到达 FPS、`availableIncomingBitrate`）判定，不再下载测速资源；降档 `stepDownTarget()` 一次跨两档（1440p→720p、1080p→360p，最低档夹到最低视频档），坏样本 3 个确认，最低视频档不健康时停到 audio-only 并在音频健康 15 s 后尝试回视频；媒体 RTT > 800 ms 禁止升档；ICE 增加 UDP RTT > 300 ms（且余量 ≥ 2.5 Mbps）与媒体 RTT > 2 s 时的 TCP 重协商，最多切 2 次并记住上次成功传输 30 分钟。`ppcdn.js` 去掉已不再被 SDK 读取的 `window.__pplayerBwProbeUrls` 配置；tencent 线路代码不变 |
| `v1.0.34` | 降级改为一降到底：带宽探针判定需要降档时，1440p/1080p/720p 统一落 360p（`getDowngradeTargetStreamName()`），不再让 1440p 先停 720p；`getStallDowngradeTarget()` 直接复用同一落点，卡顿/视频帧停滞/看门狗两窗无媒体与带宽降级只有一个落点规则。360p→audio 保持最后一步，视频档不会直接跳 audio-only；360p 缺失时退回最近的可用视频档 |
| `v1.0.33` | `1001`–`1008` 的逐条 `[WebRTC] event=...` 日志默认关闭：弱网下一个连接重试周期每秒一行，日志量过大。事件仍然记录在播放器实例上（`__abrLastConnectEventAt` / `__abrLastConnectCode`），看门狗继续把它们算作进展，并只在延长观察窗的 `[ABR]` 行里带上最后一次事件码。开关为 `CONFIG.LOG_WEBRTC_EVENTS`（默认 `false`，排查时置 `true` 即可恢复） |
| `v1.0.32` | Heavy lag 补上「SDK 没报 1009/1010」的场景：`webrtcstats` 的累计帧计数（`framesReceived`/`framesDecoded`）连续 `STALL_THRESHOLD_MS` 不增长时，按卡顿落点**直接落到 360p**（`maybeDowngradeForMediaStall()`），并带 `{ emergency: true }` 跳过 50 s 冷却；判定要求页面可见、未暂停、stats 仍在 `MEDIA_STALL_STATS_FRESH_MS` 内上报、每播放器实例只降一次。看门狗第二窗若一帧媒体都没有也直接落 360p，而不是停手等 `-2004`；已出媒体只是没起播时仍不动档位。`performDowngrade()` 新增 `options`（`emergency` 跳过冷却） |
| `v1.0.31` | auto 模式下 Heavy lag（`Stall > 5000ms`）的降档目标改为**直接 360p**：新增 `getStallDowngradeTarget()`，1440p/1080p/720p 卡顿都落到 `economic`，不再按固定落点各降一档；360p 卡顿仍按固定落点落到 audio-only。`performDowngrade()` 新增 `targetOverride` 参数，override 优先于升级回滚、探针读数和固定落点；升级观察期内卡顿仍记一次升档失败。冷却与 `isSwitching` 限制不变，手动档不受影响 |
| `v1.0.30` | 澄清 `-2004` = `PLAY_ERR_SERVER_DISCONNECT`（SDK 重试耗尽后的服务器断开，不是地址错误），`webrtcConfig.connectRetryCount` 由 1 恢复为 SDK 默认的 3；看门狗把 `debug` 的 WebRTC 生命周期事件（`1001`–`1008`）也算进展，一整窗内仍有事件时只延长、不重建；切流打印脱敏的 `[Switch]/[Init] target URL` 便于与手动对比（详见 §8.2、§8.5） |
| `v1.0.29` | 切流刚落地就报致命错误时按手动方式处理：该档自本次切换起还没出过画（`currentStreamHasPlayed`）就先同档重试一次（`error_retry`），每档只重试一次（`errorRetriedStream`，`playing` 后清零），失败才走 `markUpgradeFailure` + 固定落点降档；错误路径不再调用 `cleanupPlayerDom()`，旧连接统一由 `attachPlayer() → destroyPlayer()` 拆除 |
| `v1.0.28` | 让 ABR 切流与手动选档走同一套调用序列：`safeSwitchToStream()` 先执行 `[Init] Checking capabilities...`（`initStatApiConfig`/`detectHevcCapability`），再解析地址、再 `attachPlayer()`；新增 `playerGeneration` 切换序号，异步切流在解析地址前后各校验一次，已有更新播放器时放弃本次切流，避免旧切流覆盖手动/更新的播放器 |
| `v1.0.27` | 切流按手动切档的方式执行：切流开始/起播/报错后 8 s 内不跑带宽探针（`SWITCH_PROBE_QUIET_MS`），冷却判断提前到探针之前，切流不再清零探针基线；看门狗不再自行降档，降级未起播只同档重连一次，之后把结果交给播放器 |
| `v1.0.26` | 修复自动切档卡死：看门狗先看进展（`playerHasProgress`/`playerHasMedia`），慢连接延长观察窗或同档重建连，连续两个窗口无起播才降一档；不再因「切档慢」触发 `markUpgradeFailure` |
| `v1.0.25` | 去掉致命错误直接强制降到 audio-only：`getFatalDowngradeTarget()` 复用固定落点（1440p→720p、1080p→360p、720p→360p，只有 360p→audio），观察期内仍优先回滚 |
| `v1.0.24` | 按根因修复 Slow 4G 不升档：探针改为只计后半段吞吐（去掉建连/RTT 与慢启动）、单个塌陷样本不计入降档确认（`PROBE_SUDDEN_DROP_RATIO`）；audio→360p 门槛恢复 1000 kbps |
| `v1.0.23` | 修复 Slow 4G 无法升档：audio→360p 门槛 1000→700 kbps；audio-only 稳定 60 s 后清零升档失败退避（`maybeResetUpgradeFailure`）。门槛改动已被 v1.0.24 撤回，退避清零保留 |
| `v1.0.22` | 修复 Fast 4G→Slow 4G 抖动：audio 升档门槛 300→1000、dwell 15 s + 双样本；升档失败递增退避（90/180/600 s）；致命错误优先回滚；ABR 切流 15 s 未起播自动再降一档 |
| `v1.0.21` | audio-only 致命错误后安排重连（2 次）；播放器事件校验实例，丢弃切换瞬间的旧播放器事件 |
| `v1.0.20` | 降档改为固定落点（1440p→720p、1080p→360p、720p→360p、360p→audio），探针只决定是否降档 |
| `v1.0.19` | 降档改为跳档（1440p→720p、1080p→360p、720p→audio），探针只决定是否降档 |
| `9e99a59` | auto 模式按上次 ABR 实际档位起播（排除 1440p / audio-only），默认 720p |
| `6c2cb63` / `a20d391` | ppcdn 改为 SDK 内部 ABR（不影响本线路） |
| `1ea159c` | 修复 fwv 自动切档 |
| `965b984` | 一次返回全部质量档地址，`getWebrtcUrlForLevel()` 使用 |

## 附：关键函数索引（`abrplayer.js`）

| 函数 | 行 | 作用 |
| --- | --- | --- |
| `selectBestStreamByBitrate` | 451 | 带宽 → 档位（降档已不再使用） |
| `selectDowngradeStreamForCurrent` | 467 | 判断是否降档并取落点 |
| `getDowngradeTargetStreamName` | 300 | 降档固定落点（视频档一降到 360p） |
| `getStallDowngradeTarget` | 321 | 卡顿（Heavy lag）直接落到 360p；360p 才落到 audio |
| `markUpgradeFailure` | 493 | 升档失败退避（90/180/600 s） |
| `maybeResetUpgradeFailure` | 511 | 视频/音频档稳定 60 s 后清零失败退避 |
| `audioOnlyUpgradeAllowed` | 524 | audio-only 升档 dwell |
| `playerHasMedia` | 724 | 切流是否已出媒体（stats / readyState / 画面） |
| `playerHasProgress` | 737 | 切流是否仍有进展（元数据 / buffered） |
| `armSwitchWatchdog` | 851 | 切流观察窗：延长、同档重连；SDK 生命周期事件也算进展；两窗无媒体时直接落 360p |
| `recordVideoProgress` | 756 | 用累计帧计数判断视频是否还在到达（media stall 依据） |
| `mediaStallMs` | 777 | 距最后一次视频帧前进过了多久 |
| `maybeDowngradeForMediaStall` | 787 | 视频帧停止增长 → 按卡顿落点直接落 360p（跳过冷却） |
| `pauseAbrBandwidthProbe` / `abrProbePaused` | 432 / 443 | 切流/起播后 8 s 探针静默窗 |
| `scheduleAudioOnlyReconnect` | 953 | audio-only 失败后的 8 s 重连 |
| `maybeDowngradeByBandwidth` | 975 | 低带宽确认计数、瞬态过滤与触发 |
| `probeAvailableBandwidth` | 1024 | 执行探针并记录结果 |
| `playbackHealthyForUpgrade` | 1178 | 探针/升档健康门 |
| `maybeProbeAndUpgrade` | 1186 | 每个 tick 的完整决策 |
| `getFatalDowngradeTarget` | 1290 | 致命错误降档落点（复用固定落点） |
| `shouldRetrySameRungAfterError` / `retrySameRungAfterError` | 1303 / 1314 | 切换后还没出画就报错：同档重试一次（每档一次） |
| `performDowngrade` | 1328 | 降档执行（卡顿/探针/致命错误） |
| `performUpgrade` | 1387 | 升档执行 |
| `attachPlayer` | 1484 | 建播放器、注册事件、重启监控、递增 `playerGeneration` |
| `startMonitorLoop` | 1795 | 2 s 监控循环 |
| `safeSwitchToStream` | 1823 | 手动式前置步骤 → 取地址 → 校验切换序号 → 真正切流 |
| `playerGeneration` | 182 | 切换序号：旧异步切流在解析地址后发现自己已被更新播放器取代就放弃 |
| `rememberAbrPlaybackQuality` / `savedAbrStartQuality` | 270 / 278 | 起播档位记忆 |
| `probeBandwidth`（`utils.js`） | 389 | HTTP 测速实现 |
| `startSiteAbr`（`main.js`） | 1098 | 起播入口 |
| `pickInitialAutoStream`（`main.js`） | 908 | 起播档位选择 |
| `describePlaybackUrlForLog`（`utils.js`） | 155 | 打印脱敏后的目标地址（隐藏签名，保留 host/path/`txTime`） |

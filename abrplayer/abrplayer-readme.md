# AbrPlayer 技术说明

本文档按当前代码实现整理，核心文件为：

- `abrplayer/index.html`
- `abrplayer/js/v3/utils.js`
- `abrplayer/js/v3/abrplayer.js`
- `abrplayer/js/v3/main.js`
- `backend/play.go`

## 运行方式

AbrPlayer 是静态 Web 播放页，由 `backend/` 托管。默认访问地址：

```text
http://127.0.0.1:8080/
```

常用 URL：

```text
/?site=studio_demo1&view=fwh&quality=auto
/?site=studio_demo2&view=fwv&quality=720P
/?site=studio_demo1&view=fwh&quality=audio
```

普通播放页进入后自动静音播放，点击音量按钮可开启声音；从 Manual Play 或 API Document 切回 Auto Play 也会立即播放当前选择。
进入普通页面或单路游戏 iframe 时会先请求当前现场、视角的无声直播预览图，即使首次访问也可显示。预览约每秒更新 5 帧，视频起播后自动收起。iOS Safari 低电量模式下可继续观看预览，也可点击画面重试播放。预览帧超过 1.5 秒未更新时会清空。

内嵌单路播放器带 `autoplay=1` 时同时尝试自动静音播放视频。纯音频档、手动流地址和 multipusher 的 `preview=grid` 使用各自的播放界面。仅预览图片正常显示不会触发 `onSuccess`；若浏览器明确阻止自动播放，则回传带 `autoplayBlocked: true`、`playbackStarted: false` 的 `onSuccess`，方便游戏先进入。

预览接口为 `GET /api/play/live-preview.jpg?site=demo1&view=fwh`。前端按约 5 FPS 请求 JPEG；所有现场和视角均在首次预览请求时按需启动 FFmpeg 截图任务。同一现场和视角的观看者共用最新画面，空闲 60 秒后停止。截图优先使用 standard 档，断开后尝试 economic。部署时需同时更新后端和播放器；Docker 镜像已包含 FFmpeg，独立运行后端时需将 `ffmpeg` 加入 PATH。

## URL 参数

| 参数 | 说明 |
| --- | --- |
| `site` | 支持 `studio_demo1`、`studio_demo2`，也可由流名推断。 |
| `view` | 支持 `fwh`、`fwv`。`studio_demo1` 默认 `fwh`，`studio_demo2` 默认 `fwv`。 |
| `quality` | 支持 `auto`、`1080P`、`720P`、`360P`、`audio`，内部归一化为 `auto`、`high`、`standard`、`economic`、`bottom`。 |
| `bottom` / `economic` / `standard` / `standardHevc` / `high` | 可覆盖对应档位的精确流名，multipusher 预览链接会使用这些参数。 |
| `embedded` | `1` 时进入内嵌模式：隐藏播放器边框/控制栏，画面按 cover 铺满 iframe（保持比例、不留左右黑边，超出部分裁切）；`preview=grid` 的宫格也按 cover 铺满。 |
| `autoplay` | 内嵌单路播放器设为 `1` 时进入后自动静音播放；普通页面进入后默认自动静音播放。浏览器禁止自动播放时可点击画面重试。 |
| `preview` | `grid` 时显示预览网格。 |
| `muted` | `1` 时静音播放；页面自动播放时也会静音起播。 |
| `controls` | 仅 `embedded=1` 生效。播放控制按钮白名单：默认 `none`，隐藏整条控制栏；`all` 显示整条控制栏；也可用逗号列出要保留的按钮，如 `play,time`。 |
| `hideControls` | 仅 `embedded=1` 生效。播放控制按钮黑名单，逗号分隔，如 `fullscreen,mute`。 |

控制按钮 token：`play`（别名 `pause`）、`mute`（别名 `volume`）、`progress`、`time`、`fullscreen`、`rate`、`live`、`captions`、`audio`、`chapters`、`descriptions`、`pip`、`quality`。`hideControls` 也接受 `none` / `all` 表示隐藏整条控制栏。

例如只要画面和一个静音按钮：

```text
/?site=demo1&view=fwh&quality=auto&embedded=1&autoplay=1&muted=1&controls=mute
```

隐藏全屏和音量：

```text
/?site=demo1&view=fwh&quality=auto&embedded=1&autoplay=1&muted=1&hideControls=fullscreen,mute
```

## Iframe 事件控制（免刷新切换）

内嵌时不要让父页面修改 iframe 的 `src`，改为向 iframe 发送 `postMessage`。播放器会在不刷新的情况下应用 site / view / quality 变化并自动重新播放。

推荐使用一个组合消息：

```javascript
const frame = document.querySelector('#abrplayer');
frame.contentWindow.postMessage({
  type: 'abrplayer:set',
  site: 'studio_demo2',
  view: 'fwv',
  quality: 'high'
}, '*');
```

也支持单字段消息和旧式写法：

```javascript
frame.contentWindow.postMessage({ type: 'abrplayer:site', value: 'studio_demo1' }, '*');
frame.contentWindow.postMessage({ type: 'abrplayer:view', value: 'fwh' }, '*');
frame.contentWindow.postMessage({ type: 'abrplayer:quality', value: 'standard' }, '*');
frame.contentWindow.postMessage({ action: 'setQuality', quality: 'economic' }, '*');
```

| 消息字段 | 可选值 | 说明 |
| --- | --- | --- |
| `site` | `studio_demo1`、`studio_demo2`，或流名/`demo1-fwh` 等 | 切换现场；单独切换 site 时会使用该 site 的默认 view。 |
| `view` | `fwh`、`fwv` | 切换横屏/竖屏视角。 |
| `quality` | `auto`、`original`、`high`、`standard`、`economic`、`bottom` / `audio-only` | 切换质量档位。 |
| `cdn` | `tencent`、`ppcdn` | 切换 CDN 线路。 |
| `muted` | `true` / `false` / `1` / `0` | 设置静音。 |
| `type: 'abrplayer:play'` | - | 用当前选择重新起播。 |
| `type: 'abrplayer:getState'` | - | 请求播放器回传当前状态。 |

播放器只会接受来自 `window.parent` 的消息，并会向父页面回传事件：

| 事件 | 说明 |
| --- | --- |
| `abrplayer:ready` | 播放器初始化完成，父页面可以开始发送控制消息。 |
| `abrplayer:state` | 每次应用 site/view/quality/cdn 变化后回传当前状态（`site`、`view`、`quality`、`cdn`、`muted`、`mode`），并带本次命令的 `requestId`。 |
| `onSuccess` | 真正开始播放时回传一次，带 `requestId`、`trigger`、`stream`、`streamSource`、`quality`、`resolution`、`codec`、`loadTimeMs`。浏览器阻止自动播放时也会回传一次，带 `phase: 'autoplay-blocked'`、`autoplayBlocked: true`、`playbackStarted: false`，表示可以进入游戏，但视频尚未播放。`source` 始终是 `abrplayer`，实际起播的源流名在 `streamSource`。弱网超时后重连成功仍会补发带 `recovered: true` 的成功事件。 |
| `onAutoplayBlocked` | 浏览器要求用户点击播放时回传，带 `requestId`、`trigger`、`stream`、`reason: 'autoplay-blocked'`；随后同一请求回传上述 `onSuccess`。用户点击画面后重试播放，不重复回传 `onSuccess`。 |
| `onError` | 播放失败时回传一次，带 `requestId`、`trigger`、`phase`、`reason`、`message`；控制消息本身执行失败时为 `phase: 'command'`。 |
| `onMute` | 静音状态变化时回传，带 `muted`；以 `muted=1` 起播时，控制通道就绪后会补发一次初始静音状态。 |

播放结果说明：

- 每次起播（首次加载、控制消息、ABR 自动切流）都会产生一个新的 `requestId`。
- 控制消息触发的起播，其 `onSuccess` / `onError` 的 `requestId` 与对应 `abrplayer:state` 相同，调用方可据此判断某次请求的结果。
- 20 秒内没有首帧会以 `reason: 'timeout'` 触发 `onError`；无地址、播放器初始化失败、致命播放错误等会立即触发。
- 同一页面内（非 iframe）也可以直接用 `window.AbrPlayerEvents.onSuccess` / `onAutoplayBlocked` / `onError` / `onMute` 注册回调。

父页面监听示例：

```javascript
window.addEventListener('message', function (event) {
  const msg = event.data || {};
  if (msg.source !== 'abrplayer') return;

  if (msg.type === 'abrplayer:ready') {
    // 可以开始发送控制消息
  } else if (msg.type === 'abrplayer:state') {
    console.log('player state:', msg.site, msg.view, msg.quality, msg.cdn);
  } else if (msg.type === 'onSuccess') {
    console.log('playing:', msg.stream, msg.resolution, msg.requestId);
  } else if (msg.type === 'onError') {
    console.warn('play failed:', msg.reason, msg.message, msg.requestId);
  } else if (msg.type === 'onMute') {
    console.log('muted:', msg.muted);
  }
});
```

## 后端接口

### `GET /api/settings/app-env`

返回当前 AbrPlayer 运行环境和外部 StatAPI base URL。播放器加载或播放前会请求该接口，并用 `baseUrl` 拼接埋点接口。

成功响应：

```json
{
  "code": 200,
  "msg": "OK",
  "data": {
    "env": "test",
    "domain": "https://lotto-videostat.gelotto-test.com",
    "baseUrl": "https://lotto-videostat.gelotto-test.com"
  }
}
```

默认环境：

| env | StatAPI base URL |
| --- | --- |
| `test` | `https://lotto-videostat.gelotto-test.com` |
| `uat` | `https://lotto-videostat.gelotto-uat.com` |
| `stag` | `https://lotto-videostat.numericgame.io` |
| `prod` | `https://lotto-videostat.numericgame.ph` |

如果接口不可用或返回空域名，播放器会跳过埋点上报。当前 backend 不提供本地 `/api/stat/*` 兜底接口。

### `GET /api/play/txUrl`

返回腾讯云 WebRTC 播放地址。该接口固定请求 AbrPlayer 同源 backend，不走 StatAPI 域名。

调用方式一：按现场、视角和质量解析流名。

```text
GET /api/play/txUrl?site=studio_demo1&view=fwh&quality=720P
```

调用方式二：按精确流名请求。

```text
GET /api/play/txUrl?stream=demo1-fwh_standard_hevc
```

`stream` 优先级高于 `site/view/quality`。`stream` 只允许字母、数字、`-`、`_`，最大 128 字符。

质量到流名映射：

| quality | streamQuality | 请求流名 |
| --- | --- | --- |
| `auto` | `standard` | `{base}_standard`，播放器侧可根据 HEVC 支持优先切到 `{base}_standard_hevc` |
| `1080P` / `high` | `high` | `{base}` |
| `720P` / `standard` | `standard` | `{base}_standard` |
| `720P_HEVC` / `standard_hevc` / `hevc` | `standard_hevc` | `{base}_standard_hevc` |
| `360P` / `economic` | `economic` | `{base}_economic` |
| `audio` / `bottom` | `bottom` | `{base}_economic`，播放器关闭 video，仅保留 audio |

基础流名映射：

| site | view | base |
| --- | --- | --- |
| `studio_demo1` | `fwh` | `demo1-fwh` |
| `studio_demo1` | `fwv` | `demo1-fwv` |
| `studio_demo2` | `fwh` | `demo2-fwh` |
| `studio_demo2` | `fwv` | `demo2-fwv` |

成功响应：

```json
{
  "code": 0,
  "msg": "success",
  "data": {
    "webrtc": "webrtc://play.example.com/live/demo1-fwh_standard_hevc?txTime=...&txSecret=...",
    "stream": "demo1-fwh_standard_hevc",
    "site": "",
    "view": "",
    "quality": "stream",
    "streamQuality": "standard_hevc",
    "txTime": "...",
    "txSecret": "..."
  }
}
```

## 页面选择器

| 控件 | 当前值 |
| --- | --- |
| Site name | `studio_demo1`, `studio_demo2` |
| View name | `fwh`, `fwv` |
| quality level | `auto`, `1080P`, `720P`, `360P`, `audio` |

`quality=auto` 使用浏览器侧 ABR 自动选择。其他质量为手动指定，不启用自动升降级。

## 流梯和 audio-only

以基础流名 `{siteName}` 为例：

| 档位 | 逻辑流名 | 播放请求 | 码率 | 编码 |
| --- | --- | --- | --- | --- |
| bottom | `{siteName}_audio` | `{siteName}_standard` | 128k audio 逻辑档 | 播放器关闭 video |
| economic | `{siteName}_economic` | `{siteName}_economic` | 400k | H.264 |
| standard_hevc | `{siteName}_standard_hevc` | `{siteName}_standard_hevc` | 600k | HEVC |
| standard | `{siteName}_standard` | `{siteName}_standard` | 1000k | H.264 |
| high | `{siteName}` | `{siteName}` | 2000k | H.264 |

`bottom` 是播放器内部逻辑档位。播放纯音频时默认取 `_standard`（720p）音轨。

## HEVC 策略

播放器使用 `MediaCapabilities.decodingInfo()` 检测 HEVC 支持。standard 质量有两个子流：

- 支持 HEVC 且未处于 HEVC backoff：优先 `{siteName}_standard_hevc`
- 不支持 HEVC 或 HEVC 回退中：使用 `{siteName}_standard`

当前 `HEVC_BACKOFF_MS = 300000`。HEVC 非网络错误会回退到 H.264 standard，并在 5 分钟内避开 HEVC；网络疑似异常则按普通降级处理，不永久禁用 HEVC。

## ABR 阈值

> 完整算法（状态机、探针实现、确认次数、时序、已知边界）见
> [`doc/tencent-abr-algorithm.md`](../doc/tencent-abr-algorithm.md)。本节只列关键参数。

当前 `abrplayer/js/v3/abrplayer.js` 的关键配置（tencent 线路）：

```javascript
const CONFIG = {
  SCRIPT_VERSION: 'v1.5.13',
  ABR_SWITCH_COOLDOWN_MS: 50000,
  MONITOR_INTERVAL_MS: 2000,
  UPGRADE_PROBE_INTERVAL_MS: 12000,
  AUDIO_ONLY_RECONNECT_DELAY_MS: 8000,
  AUDIO_ONLY_RECONNECT_MAX_ATTEMPTS: 2,
  UPGRADE_CONFIRM_COUNT: 1,
  PROBE_SUDDEN_DROP_RATIO: 0.4,
  AUDIO_ONLY_UPGRADE_CONFIRM_COUNT: 2,
  AUDIO_ONLY_UPGRADE_MIN_DWELL_MS: 15000,
  DOWNGRADE_CONFIRM_COUNT: 3,
  SEVERE_DOWNGRADE_CONFIRM_COUNT: 1,
  UPGRADE_PROBATION_MS: 15000,
  UPGRADE_FAILURE_BACKOFF_MS: [90000, 180000, 600000],
  UPGRADE_FAILURE_RESET_MS: 60000,
  SWITCH_START_TIMEOUT_MS: 15000,
  SWITCH_PLAY_RETRY_GRACE_MS: 10000,
  SWITCH_PROBE_QUIET_MS: 8000,
  HEVC_BACKOFF_MS: 300000,
  NETWORK_ERROR_GRACE_MS: 60000,
  BITRATE_DOWN_FACTOR: 0.6,
  STALL_THRESHOLD_MS: 5000,
  MEDIA_STALL_STATS_FRESH_MS: 10000,
  BATTERY_LOW_LEVEL: 0.2,
  LOW_POWER_MAX_QUALITY: 'standard',
  PAGE_SUSPEND_GAP_MS: 6000,
  RESUME_MIN_HIDDEN_MS: 3000,
  RESUME_CHECK_DELAY_MS: 1500,
  RESUME_MEDIA_GRACE_MS: 4000,
  RESUME_STALL_GRACE_MS: 8000,
  RESUME_REBUILD_COOLDOWN_MS: 15000,
  USER_PAUSE_INPUT_WINDOW_MS: 5000,
  LOG_WEBRTC_EVENTS: false
};
```

```javascript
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
```

升级确认次数为 1；从 audio-only 升回视频更保守：至少停留 15 s，且需要 2 个
连续好样本。升档失败（升档切流连续两个观察窗未起播、致命错误、观察期内回滚）后暂停自动
升档 90 s / 180 s / 600 s（按连续失败次数递增）；视频档或 audio-only 稳定播放
60 s 后清零，避免 3G 阶段的失败在切到 4G 后继续禁升。

普通 audio → 360p 的门槛是 1000 kbps。之前 Slow 4G（真实约 1.2 Mbps）读出来只有
785 kbps，是**探针测量偏低**：`utils.js` 的 `probeBandwidth()` 从 `fetch` 发起前
开始计时，把 DNS/TCP/TLS/TTFB 都算进了分母。v1.0.24 改为只统计后半段传输
（120 KB 中的后 60 KB），不再计入建连/RTT 和慢启动，读数更接近真实吞吐；
门槛表本身没有改。

切网/换基站时第一个探针常常突然塌陷（例如 3313 → 787）。这类样本不计入降档确认
（`PROBE_SUDDEN_DROP_RATIO = 0.4`，低于上一样本 40% 视为瞬态），下一个仍在低水平
的样本才从 x1 开始计数。否则单个坏样本就能让 1080p 直接掉到 360p。

降级落点固定且**一降到底**（v1.0.34）：1440p / 1080p / 720p 都直接落到 360p
（视频档不直接跳 audio）；360p → audio 再降一档。探针只决定“要不要降”，不决定
降到哪一档。1440p/1080p → 360p 跨 2–3 档，按 `SEVERE_DOWNGRADE_CONFIRM_COUNT = 1`
执行；720p → 360p、360p → audio 跨 1 档，需要 `DOWNGRADE_CONFIRM_COUNT = 3`
个连续样本。auto 模式下，超过 5 秒的重度卡顿也按同样的档位顺序降级。

致命播放错误也复用同一套固定落点（v1.0.25）：15 s 观察期内回到升级前的档位，
否则按 1440p/1080p/720p→360p 下降，只有 360p 才会落到 audio-only，
不会再从 1080p/1440p 直接跳到 audio。

切流超时（v1.0.27）：ABR 自己的切流若 15 s 内没有收到 `playing`，看门狗先判断是否
还有进展——仍有元数据/缓冲/媒体数据时延长一个观察窗（慢连接不换档）；完全无进展
时先按同一档位重新建连（等同手动切档）。连接已出媒体但没起播时先补一次 `play()`
再等 10 s。连续两个窗口都没起播时，只有升档会回滚到升级前的档位；降级/回退若这两个
窗口内一帧媒体都没有，则直接落到 360p（见下段），已出媒体只是没起播时仍停掉看门狗、
把结果交给播放器自己的错误/结果计时器。audio 切流超时则转为 8 s 重连（最多 2 次）。

切流两窗都没有媒体（v1.0.32）：降级/回退如果连续两个观察窗内 `webrtcstats` 一帧视频
都没报过（`playerHasMedia()` 为假），说明这一档在当前链路根本拉不到数据，看门狗按卡顿
落点**直接降到 360p**（`performDowngrade(..., { emergency: true })`，不受 50 s 冷却
限制），日志为 `[ABR] Switch to X never delivered media within N ms; dropping to Y.`，
而不是留一个冻住的画面等 main.js 的 30 s 播放结果超时和 `-2004`。如果连接已经在出媒体、
只是没起播（暂停/解码/元素状态问题），换档帮不上忙，仍按上面的方式停手。

切流静默窗（v1.0.27）：切流开始、切流起播、播放器报错都会把
`ABRState.probeQuietUntil` 设为 `now + SWITCH_PROBE_QUIET_MS`（8 s），窗口内
`maybeProbeAndUpgrade()` 直接返回，不发起任何带宽探针；50 s 冷却的判断也提前到
探针之前。切流不再清零 `probedBandwidthKbps`，切流后的第一个样本仍与切流前的值
比较，`PROBE_SUDDEN_DROP_RATIO` 的瞬态保护继续生效。

ABR 切流与手动选档同路径（v1.0.28）：`safeSwitchToStream()` 先打印并执行
`[Init] Checking capabilities...`（`initStatApiConfig()` / `detectHevcCapability()`，
启动后已缓存、立即返回），再解析档位地址，再 `attachPlayer()`，日志与调用顺序都和
手动选档一致。`attachPlayer()` 每次都会递增 `playerGeneration`；异步切流在解析地址
前后各校验一次，若期间已有更新的播放器（手动选档、换台、或更新的 ABR 切流）被挂上，
就放弃本次切流，避免旧切流把新播放器覆盖掉。

切换后的首个错误（v1.0.29）：ABR 切流刚落地、新档还没出过画就收到致命错误时，先按手动
方式用**同一档位**重试一次（`error_retry`），不记升档失败、不降档；每档只保留一次这样
的重试，`playing` 成功后清零，下次再遇到还能再用。这条错误路径不再调用
`cleanupPlayerDom()`，旧连接统一由 `attachPlayer() → destroyPlayer()` 按「解绑事件 →
dispose provider → 清 DOM」拆除。
只有重试仍失败（或该档已经出过画、属于真实劣化）才走 `markUpgradeFailure` + 固定落点
降档；升级途中未出画的失败仍走观察期回滚。

SDK 重连预算与 `-2004`（v1.0.30）：`-2004` 是 TXLivePlayer 的 `PLAY_ERR_SERVER_DISCONNECT`
（连接断开），只有在它自己的 `connectRetryCount` 次重连（间隔 `connectRetryDelay`，每次
`connectTimeout`）全部耗尽后才会上报；地址/签名问题走 `-2002`/`-2003`，`-2001` 是浏览器
不支持。`webrtcConfig` 因此保留 SDK 的重试预算（`connectTimeout 5 s`、`connectRetryDelay 1 s`、
`connectRetryCount 3`），不再压到 1 次——旧值在链路刚恢复时约 11 s 就放弃，而同一时刻手动
重选档位 2 s 就能连上。同时看门狗把播放器正在上报的 WebRTC 生命周期事件（`debug` 里的
`1001`–`1008`，如 `1005` 表示 SDK 正在自行重连）也当作进展：一整窗内还有这类事件时只延长
观察窗，不重建播放器，避免把 SDK 的重连循环清零。

日志量（v1.0.33）：`1001`–`1008` 的逐条 `[WebRTC] event=...` 日志默认关闭
（`CONFIG.LOG_WEBRTC_EVENTS = false`）。弱网下 SDK 每个连接/重试周期都会发这些事件，
一秒一行，日志量过大；事件本身仍然记录在播放器实例上（`__abrLastConnectEventAt` /
`__abrLastConnectCode`），看门狗继续把它们算作进展，只在延长观察窗的 `[ABR]` 行里带上
最后一次事件码（`(last WebRTC event 1005)`）。排查连接问题时把开关改为 `true` 即可恢复。

重度卡顿（v1.5.11）：腾讯线路 auto 模式起播后，缓冲或视频接收停滞超过 5 秒时，
跳过 50 秒切档冷却，直接降到 `economic`（360p）并继续视频播放。已在 360p 时再次发生重度卡顿，进入纯音频。
视频计数判断要求页面可见、播放器未暂停，且近期仍收到统计。升级观察期内出现卡顿仍计入升档退避。

手动起播时，`startLevelStream()` 输出经过脱敏的 `[Init] target URL: ...`，保留 host、path 和 `txTime`。

起播档位：auto 模式优先按上次 ABR 实际播放的档位起播（保存在 30 天有效的
`phil_abr_restart_quality` cookie，只记录 `economic` / `standard` / `high`）。
最高的 1440p 和最低的 audio-only 不作为起播档位；没有保存值或对应档位不可用时
回到 720p。这个 cookie 只由 ABR 自己的切换写入，手动档位不会影响它。

## ppcdn 线路 ABR

`cdn=ppcdn` 时换层完全由 `abrplayer/js/ppcdn/pplayer-sdk.js` 内部的客户端 ABR
完成（v1.0.45 同步自本地 pplayer 工作区，打包在 SDK 里的 `abr-engine.mjs`），页面不再
叠加第二套 ABR 算法（原来的 `js/ppcdn/ppcdn-abr.js` 已删除）：

- 判定信号全部来自 WebRTC 接收统计，不再下载测速资源：媒体 RTT（相对本会话基线
  的 1.3 倍内算稳定、超过 2 倍且高出 120 ms 算拥塞）、丢包率（≥1% 算坏、≥5% 算
  严重、≤0.3% 才算健康）、解码 FPS（低于源 FPS 的 75%）、到达 FPS（TCP 排队时
  帧到达变慢）以及接收端容量估计 `availableIncomingBitrate`；
- 坏样本连续 3 个才降档（`BAD_MEDIA_CONFIRMATIONS`），好样本连续 5 个才考虑升档；
  升档用 Stat 面板显示的最近 5 秒解码帧数加权平均 FPS，与最近约 5 秒收到的视频帧数平均帧率比较；
  解码帧率不低于源帧率减 2 FPS 即算足帧，不因单秒接收或解码计数波动清空连续好样本。
  单次即时解码计数偏低不会清空升档健康样本；连续 3 次低帧仍可降档，停帧检测也继续使用即时计数；
  单次轻微丢包或 RTT 波动则重置连续好样本计数，同时保留稳定观察窗口；
- 降档一次跨两档（`stepDownTarget`）：1440p → 720p、1080p → 360p，更低的档位
  夹到最低视频档；按常规 ABR 降至最低档后仍不健康时进入 audio-only（`audio_only`）。切换后
  有 5 s settle 期，目标层还没渲染出来时按 `switch_rendering` 处理、不计坏样本；
- 停在 audio-only 后，要 15 s 连续健康的音频、稳定 RTT 且容量够最低视频档才试着
  回视频；失败回滚到 audio 并进入升档退避（90 s 起，最长 8 min）；
- 低电量（Battery Status API 可用时，电量 ≤20% 且未充电）把最高档限制在 720p：
  `setMaxHeight(720)` 对自动升档、手动选档和起播同时生效；当前高于 720p 时立即
  降到最高允许档（reason `battery_cap`），充电或电量恢复后解除上限。iOS Safari
  没有该 API，这条策略在 iPhone 上不生效；
- 已起播的视频缓冲或画面冻结超过 5 秒时，SDK 直接进入纯音频，优先保留当前 WebRTC
  连接的音轨。原连接断开或发生切换时，从最低可用视频档取音轨；
- 页面隐藏时保持媒体元素播放，音频可继续播放。ABR 暂停决策，隐藏时间不计入卡顿或升档观察窗口；
- 媒体 RTT > 800 ms 时禁止升档，并把禁升状态锁 5 s；升档先做 10–15 s trial，
  不健康就回到原来的档位并退避；
- 决策通过 `SELECT_LAYER`（reason 如 `congestion` / `fps_low` / `decode_stall` /
  `audio_only` / `upgrade_rollback`）执行，与手动换层走同一条路径；
- 忽略边缘端下发的 `ABR_RECOMMEND`（服务端 ABR 循环已停用），档位只由播放端决定；
- 起播采用服务端 `TRACKS_INFO` 的 active 轨道；没有 active 时按画面实际分辨率
  匹配，两者都没有才退回最高档；
- 换层确认后把接收端的 `jitterBufferTarget`/`playoutDelayHint` 临时压到 0
  （3 秒后恢复原缓冲，`forceLayerRender`），避免新档位的关键帧排在旧档位的
  迟到帧后面；`Resolution Changed` 日志会附带“距换层多少 ms”，目标层真正出帧时
  `notifyLayerRendered()` 会重置 settle 与观察窗；
- WHEP/控制通道重连时（`beginSession`）丢弃上一会话的当前档位和待切换状态，
  下一次 `TRACKS_INFO` 用服务端 active 轨道或画面实际分辨率重新同步；
  audio-only 会话重建时会先记住新会话真实在播的视频档位（`lastVideoTrackId`），
  避免恢复视频后 ABR 又回到旧会话的档位。

ICE 传输：

- UDP 优先；建连时 UDP RTT > 300 ms 且链路还有余量（`availableIncomingBitrate`
  ≥ 2.5 Mbps）才改用 TCP，最多切 2 次，避免来回切换；
- 会话中媒体 RTT 连续 2 个 1 Hz 样本 > 2 s 时，用边缘的 TCP 监听重新协商同一个
  WHEP 会话；
- 最近一次成功的传输方式记住 30 分钟，下次优先复用。

页面只保留与 ABR 算法无关的交互：

- 手动选择质量后 SDK 关闭自动换层，保持所选档位；
- 重新选择 `Auto (ABR)` 后 SDK 恢复自动换层；
- 手动档位按标签记录（如 `1080p`），会话重建后在新会话上重新应用；
- `#quality-select` 里的发布端音频轨显示为 `Audio only`（对应 tencent 的 `bottom`）：
  选择后 SDK 通过 Edge 控制通道暂停视频、只保留音频；再选回 `Auto (ABR)`
  时恢复视频（最低视频档位），自动换层重新打开。

### 后台回到前台后的会话恢复

ppcdn 的控制通道（`/ws/control?session_id=...`）和 WHEP 会话绑定在同一个 `session_id` 上，mmx 端每 30 秒发一次 ping、5 秒收不到 pong 就关闭连接。页面/App 切到后台久了，控制通道可能已经被断开，而 SDK 只会拿同一个 `session_id` 重连；它要等 PeerConnection 自己 `failed` 才重建会话，中间还会先降到 audio-only，恢复时间可能几十秒。

`visibilitychange` 回到前台时，如果同时满足：

- 当前线路是 `ppcdn`、播放器处于播放状态；
- 控制通道已知断开（SDK 把状态挂在隐藏的 `#wsStatus` 上，`ws-disconnected`）；

就直接重建会话（停旧播放器 + 重新 `play`），拿到新的 `session_id` 和新 WHEP，通常 1 秒内出首帧。

为了不干扰正常观看：

- 隐藏不足 3 秒不处理（普通切标签页）；
- 两次重建之间 10 秒节流；
- 控制通道正常时不动；
- 手动选中的视频档位按标签（如 `1080p`）在新会话上重新应用（作为手动选择，SDK 自动换层保持关闭）；
- audio-only 不恢复，回到前台先播视频（观众可再次手动选 `Audio only`）。

注意：一直停留在前台时，如果控制通道单独断掉（网络抖动、边缘/LB 掉会话），本机制不会触发——那种情况仍然是 SDK 等到 PeerConnection 失败后重建。

## 低电量与页面挂起（tencent）

`abrplayer.js` 里的 `initPowerMonitor()` 在 `DOMContentLoaded` 和每次
`attachPlayer()` 时调用（幂等），处理两类低功耗信号：

- **能读到电量时**（Chrome / Edge / Android）：电量 ≤20% 且未充电进入低电量模式。
  该上限**只对 ABR（auto）模式生效**：不主动测速、自动升档与按上次档位起播都
  封顶 720p；如果当前 ABR 档位高于 720p，会以 `[ABR] LOW POWER CAP` 立即切到
  720p，避免继续耗电。手动选档是观众选择，不受电量影响（手动选 1080p/1440p
  不会被降档），也不会被封顶。
- **所有浏览器**：`visibilitychange` / `pagehide` / `pageshow` 以及监控循环间隔
  （>6 s）识别页面挂起。隐藏不足 3 s 不处理；回到前台后若元素仍暂停且不是观众
  主动暂停，先补 `play()`；再等 4 s 视频计数仍不前进，就在**同一档位**重建
  （`resume`，交给切流看门狗），并在 8 s 内暂停冻结检测，避免刚恢复就被判卡顿
  降到 360p。手动选档只补 `play()`，不会自动重建。

iOS Safari 没有 Battery Status API，读不到系统「低电量模式」；iPhone 上低电量
模式主要通过更快锁屏导致页面挂起，因此由上面的挂起恢复路径兜底。日志以
`[Power]` 开头，详见 [`doc/tencent-abr-algorithm.md`](../doc/tencent-abr-algorithm.md) §8.6。

## 带宽探测

主动测速只下载同源静态资源，不依赖视频编码能力：

```text
NIOES8001.jpeg
```

当前实现最多读取 120 KB，最多等待 5 秒，返回单位为 kbps。吞吐只统计后半段
（收到 60 KB 之后），不计入建连/RTT 和 TCP 慢启动。测速不可用或结果为 0 时保持
当前流并记录网络异常日志，不强制切到 audio。

## 播放与切流

播放器使用腾讯云 `TCPlayer`。WebRTC 切流为 hard switch：

1. 切换前调用 `freezeLastFrame()` 把最后一帧绘制到 canvas。
2. 销毁旧播放器实例。
3. 根据目标流重新请求 WebRTC URL。
4. 创建新的 `TCPlayer` 实例。
5. 新流进入 `playing` 后移除 canvas。

auto 模式的**第一次起播也按一次切流处理**：`startSiteAbr()` 以 `initialStart: true`
建播放器，`attachPlayer()` 置 `isSwitching = true` 并以 `initial_start` 武装同一个
切流看门狗。弱网下首次 720p 建连如果既不出画、也不报 fatal error，看门狗会先同档
重连一次，第二个空窗再落到 360p（360p 才继续到 audio-only），不再干等 TCPlayer
报 `-2004`。手动选档/切台仍然不设看门狗。取地址失败也会等 1.2 s 重试一次后再报
`onError`。

embed 的播放结果在超时（20 s）后不会永久锁死：如果播放器随后重连成功，
`onSuccess` 仍会补发并带 `recovered: true`，父页面据此撤掉错误遮罩。

播放器进入 audio-only 时：

- 逻辑质量标记为 `bottom`。
- 默认取 `standard` 音轨。TCPlayer 配置 `receiveVideo=false`、`receiveAudio=true`。
- 页面隐藏 video，显示本地 fallback snapshot。
- 兜底 audio 流上的 fatal player error 会被抑制，避免反复降级。

## 截图兜底

1080P 或 720P 视频流进入 `playing` 后，前端会把当前视频帧保存到浏览器 `localStorage`；360P 不更新截图：

```text
localStorage key: abrplayer:fallbackSnapshot
```

只保存一张最近截图，最长边压缩到不超过 960px。切到 audio-only 时，播放器从 `localStorage` 读取 JPEG data URL 并绘制到 `snapshot-canvas`，避免 `receiveVideo=false` 时黑屏。

## 播放错误处理

当前 fatal error code：

```text
14, 1001, 1002, -2001, -2004, -2005
```

`-2004` = `PLAY_ERR_SERVER_DISCONNECT`（服务器 / WebRTC 连接断开，SDK 重试耗尽后上报），
不是地址无效；地址/签名问题表现为 `-2002`（拉流失败）、`-2003`（播放失败），
`-2001` 是浏览器不支持。

处理顺序：

1. audio-only 兜底流错误：清理错误状态，8 秒后重连，最多两次。音频恢复后取消重连。
2. 自动播放重度卡顿后收到 `-2004`：按固定落点降档。
3. 其他 `-2004` 且流名包含下划线：尝试 legacy 流名回退。
4. HEVC 网络异常：按网络问题降级，不进入 HEVC backoff。
5. HEVC 非网络错误：回退到 H.264 standard 并进入 HEVC backoff。
6. 其他 fatal error：15 s 观察期内回到升级前的档位，否则按固定落点下降（1440p/1080p/720p→360p，只有 360p 落到 audio-only）；并暂停自动升档 90 s / 180 s / 600 s（按连续失败次数递增）。

## StatAPI 上报

播放器通过 `GET /api/settings/app-env` 获取 StatAPI base URL，然后拼接：

```text
{statapiBaseUrl}/api/stat/play/start
{statapiBaseUrl}/api/stat/play/end
{statapiBaseUrl}/api/stat/lag
```

播放签名接口不走 StatAPI 域名，固定请求同源：

```text
/api/play/txUrl?stream={stream name}
```

## 控制台日志

播放成功时会输出以下日志，控制台会放大并加粗 `resolution` 字段。

```text
[Player] playing stream=..., quality=..., level=..., codec=..., resolution=..., loadTime=... ms
```

audio 统计会输出：

```text
[PlayerAudio] stream=..., muted=..., volume=..., bitrate=... kbps, stats=...
```

## 当前限制

- 切流仍是断开旧 WebRTC、重新连接新 WebRTC 的 hard switch。
- ABR 决策完全在浏览器侧完成，服务端不做播放端 ABR。
- 同源静态资源测速不能完整代表真实 WebRTC 链路。
- `bottom` 是播放器逻辑档位。纯音频复用视频档提供的音轨。
- iOS Safari 没有 Battery Status API，读不到系统低电量模式；只能通过页面挂起/恢复间接处理。

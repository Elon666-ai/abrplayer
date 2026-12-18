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
普通页面和单路游戏 iframe 在尝试播放 2 秒后仍未出画时，开始请求当前现场和视角的无声直播预览图。浏览器明确阻止自动播放时立即请求预览。预览约每秒更新 5 帧，视频出画后自动收起。iOS Safari 低电量模式下可继续观看预览，也可点击画面重试播放。预览帧超过 1.5 秒未更新时会清空。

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
| `cdn` | `auto`、`tencent`、`ppcdn` | 自动选择（PPCDN 优先，失败切 Tencent）或固定 CDN 线路。 |
| `muted` | `true` / `false` / `1` / `0` | 设置静音。 |
| `type: 'abrplayer:play'` | - | 用当前选择重新起播。 |
| `type: 'abrplayer:getState'` | - | 请求播放器回传当前状态。 |

播放器只会接受来自 `window.parent` 的消息，并会向父页面回传事件：

| 事件 | 说明 |
| --- | --- |
| `abrplayer:ready` | 播放器初始化完成，父页面可以开始发送控制消息。 |
| `abrplayer:state` | 每次应用 site/view/quality/cdn 变化后回传当前状态（`site`、`view`、`quality`、`cdn`、`muted`、`mode`），并带本次命令的 `requestId`。 |
| `onSuccess` | 真正开始播放时回传一次，带 `requestId`、`trigger`、`stream`、`streamSource`、`quality`、`resolution`、`codec`、`loadTimeMs`。浏览器阻止自动播放时也会回传一次，带 `phase: 'autoplay-blocked'`、`autoplayBlocked: true`、`playbackStarted: false`，表示可以进入游戏，但视频尚未播放。`source` 始终是 `abrplayer`，实际起播的源流名在 `streamSource`。弱网超时后重连成功仍会补发带 `recovered: true` 的成功事件。 |
| `onAutoplayBlocked` | 浏览器阻止自动播放时回传，带 `requestId`、`trigger`、`stream`、`reason: 'autoplay-blocked'`；随后同一请求回传上述 `onSuccess`。播放器优先启用 canvas 渲染继续播放静音视频，不再做无效的定时重试；仅当 canvas 不可用时才显示 “Tap to play” 提示层，等待用户手势恢复，且不重复回传 `onSuccess`。 |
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

返回管理后台配置的 AbrPlayer 运行环境和外部 StatAPI base URL。

成功响应：

```json
{
  "code": 200,
  "msg": "OK",
  "data": {
    "env": "test",
    "domain": "https://stat-test.example.com",
    "baseUrl": "https://stat-test.example.com"
  }
}
```

默认环境：

| env | StatAPI base URL |
| --- | --- |
| `test` | `https://stat-test.example.com` |
| `uat` | `https://stat-uat.example.com` |
| `stag` | `https://stat-stag.example.com` |
| `prod` | `https://stat.example.com` |

当前 backend 不提供本地 `/api/stat/*` 兜底接口。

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

## Tencent WebRTC 自适应画质

自动档位复用当前连接的接收统计，按实际播放质量升降档。连续约 3 秒媒体质量不佳时降一档。连续健康 25 秒后试升到下一个独立流源，待新连接稳定后用约 15 秒媒体样本验证。失败回原档，后续试升依次等待 90 秒、3 分钟和 10 分钟。播放开始后超过 5 秒的重度卡顿仍走紧急降档。

TCP 重点看帧是否积压以及缓冲延迟和 RTT。UDP 也用 RTP 丢包率辅助判断。分档保留现有 ICE 策略，720p 及以上用 TCP，360p 和纯音频用 UDP。完整参数和测试方式见 [Tencent ABR 算法](../doc/tencent-abr-algorithm.md)。

## CDN 自动选线

省略 `cdn` 或指定 `cdn=auto` 时，默认从 PPCDN 起播。浏览器已有 8 小时内记录的
成功线路时，先尝试该线路。起播失败会立即尝试另一条线路，两条都失败时向宿主回传
`onError`，并在 90 秒后从 PPCDN 重新尝试。实际播放成功后更新优先线路。

## ppcdn 线路 ABR

腾讯和 PPCDN 的 WebRTC 音视频接收端默认缓冲目标都是 200 ms。含音轨的流通过同一个视频元素交给浏览器原生音画同步，软件 30 FPS 呈现只用于纯视频流。
浏览器支持时优先设置 `jitterBufferTarget`，也兼容 `playoutDelayHint`。腾讯主播放器和 PPCDN 可用 `bufferMs` URL 参数覆盖默认值（50–1000 ms）。

测试腾讯音画同步问题时，可加 `tencentVideoOnly=1` 做纯视频对照。该参数关闭音轨接收，并保持原生视频呈现，便于和普通音视频播放比较。固定同一档位和缓冲目标，分开运行两轮测试。

腾讯 WebRTC 的 Original(1440p)、High(1080p) 和 Standard(720p) 档使用 TCP ICE，Economic(360p) 和纯音频档使用 UDP ICE。自动和手动切档、重连都会按当前档位筛选 ICE 候选。手动路径未指定档位且无法识别时按 Standard 处理。

PPCDN 的档位由内置 v1.0.83 SDK 控制。平台 WHEP Auto 默认每次请求 1080p。显式指定 initialHeight 时，SDK 将起播高度限制在 720p–1080p。手动选择和起播后的自动升降档可以使用其它可用档位。

腾讯和 PPCDN Auto 的首次起播观察窗口为 60 秒。后续换档的样本稳定窗口为 4 秒。1080p→1440p 还要求连续健康 120 秒，并且该窗口平均 FPS 至少为 28。

- 平台 WHEP 的 720p 及以上用 TCP，低档和纯音频用 UDP。跨过 720p 传输边界时会重新协商，取得新会话的轨道信息后继续完成切档。连接失败按当前档位的协议重试。自定义 WHEP 保留原有传输回退策略。
- Auto 模式约每秒检查实时解码帧率、冻结、抖动缓冲输出与 RTT。TCP 关注缓冲延迟增长，UDP 也参考 RTP 丢包。连续异常约 3 秒降一档，超过 5 秒的重度卡顿可降到最低视频档。普通试升要求连续健康 25 秒，1080p→1440p 要求连续健康 120 秒且平均 FPS 至少 28，目标档再观察约 15 秒；失败回原档并退避。
- 控制 WebSocket 短暂断开时保留媒体连接，由 SDK 按退避重连，收到新的轨道快照后恢复。隐藏期间暂停 ABR 判定，音轨可继续播放。
- 低帧率卡顿计数与缓冲重叠去重由 SDK 处理，并通过 onPlaybackLag 上报。排查时可加 debug=verbose，查看 PPCDN 起播分步计时、[PP-ABR] 样本和 [PP-Decode] 日志。

## 低电量与页面挂起（tencent）

`abrplayer.js` 里的 `initPowerMonitor()` 在 `DOMContentLoaded` 和每次
`attachPlayer()` 时调用（幂等），处理两类低功耗信号：

- **能读到电量时**（Chrome / Edge / Android）：电量 ≤20% 且未充电进入低电量模式。
  该上限**只对 ABR（auto）模式生效**：暂停自动升档。如果当前 ABR 档位高于
  720p，会以 `[ABR] LOW POWER CAP` 切到
  720p，避免继续耗电。手动选档是观众选择，不受电量影响（手动选 1080p/1440p
  不会被降档），也不会被封顶。
- **所有浏览器**：`visibilitychange` / `pagehide` / `pageshow` 以及监控循环间隔
  （>6 s）识别页面挂起。隐藏不足 3 s 不处理；回到前台后若元素仍暂停且不是观众
  主动暂停，先补 `play()`；再观察 4 s，如果实际出画低于 10 FPS，就在**同一档位**重建
  （`resume`，交给切流看门狗），并在 8 s 内暂停冻结检测，避免刚恢复就被判卡顿
  降到 360p。手动选档只补 `play()`，不会自动重建。

iOS 上已起播的视频若被系统暂停，播放器会尝试在原媒体元素上恢复播放。系统要求手势时，下一次轻触可再次触发恢复。回到前台时会重置后台期间的缓冲和停帧计时，避免把隐藏时长当成前台重度卡顿。

iOS Safari 没有 Battery Status API，读不到系统「低电量模式」；iPhone 上低电量
模式主要通过更快锁屏导致页面挂起，因此由上面的挂起恢复路径兜底。日志以
`[Power]` 开头，详见 [`doc/tencent-abr-algorithm.md`](../doc/tencent-abr-algorithm.md) 的「低电量与后台恢复」。

## 播放与切流

Auto Play 和 Manual Play 的 **Protocol** 默认选择 `WebRTC`，也可以通过页面下拉框或 URL 参数选择
`HTTP-FLV`（`?protocol=http-flv`）或 `HLS`（`?protocol=hls`）。HTTP-FLV 使用 mpegts.js。
HLS 在 Safari 优先使用原生播放，其他支持 Media Source 的浏览器优先用 hls.js。跨域播放时，流源需要允许页面读取播放资源。

- 腾讯线路通过 `/api/play/txUrl` 获取签名后的 `httpFlv`。HTTP-FLV 的 `auto` 使用 standard 档，
  也可以手动选档。
- 腾讯 HLS 使用同一接口的 `hls` 字段。Auto Play 选择 `auto` 时，按 `原始流名_httpflvabr` 签名获取
  自适应码率主播放列表。播放域名需绑定 `httpflvabr` 模板。固定档位使用各自的 HLS 地址。
- PPCDN 线路使用 `/v1/play/link` 或 `/v1/play/requests` 返回的 `edgeStreamUrl`，在裸流路径后拼接
  `/h264.flv` 或 `/h264.m3u8`，并保留原有的 `txTime`、`txSecret` 和其他查询参数。
- Manual Play 的 Stream 输入也接受完整的 HTTP-FLV 或 HLS 地址。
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

iOS Safari 的自动播放拦截由 TCPlayer 的 `blocked` 事件上报：WebRTC 在 `-2003`
且视频轨已激活（有媒体但 `<video>` 仍暂停）时触发，非 WebRTC 在 `play()` 被拒时
触发。播放器监听该事件，走 `onAutoplayBlocked` 加 `onSuccess`（带
`autoplayBlocked: true`、`playbackStarted: false`），父页面据此进入游戏；如果拦截
在 20 s 超时之后才被识别，成功事件仍会补发并带 `recovered: true`。首播 15 s 看门狗
在「有媒体但元素仍为 paused」时也按同样方式上报，避免 SDK 未抛 `blocked` 时父页面
遮罩一直不撤。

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

播放器根据 URL 中的 `env` 选择 StatAPI base URL，支持 `test`、`uat`、
`staging`（也接受 `stag`）和 `prod`。URL 省略 `env` 或传空值时使用 `prod`。
播放器在 base URL 后拼接以下路径：

```text
{statapiBaseUrl}/api/stat/play/start
{statapiBaseUrl}/api/stat/play/end
{statapiBaseUrl}/api/stat/lag
```

游戏宿主首次创建 iframe 时，通过 URL 传入 `gameId`、`gameUserId`（`customerId`）
和 `gameUserName`（`userName`）。StatAPI 的 `gameTypeId` 来自 `gameId`，省略
`gameId` 或传空值时，埋点请求省略 `gameTypeId`。宿主可通过 `abrplayer:set` 消息更新字符串
`gameRound`，也可以发送空字符串清除期号。仅更新期号会保留当前播放。

腾讯和 PPCDN 线路的起播、播放时长和卡顿均由 AbrPlayer 上报到 StatAPI。请求体携带
`"reporter": "abrplayer.js"`。每条请求使用事件发生时的期号，无期号时发送
`gameRound: ""`。直接打开播放器联调时也可以在 URL 中传入 `gameUserId`。
没有用户 ID 时，使用固定匿名 ID `"000000"` 继续上报。

腾讯线路的 `play/end` 在播放期间约每 6 秒上报一次时长，暂停、播放结束、停止或切流时上报剩余
时长。PPCDN 线路在成功起播时上报 `play/start`，在会话结束时通过 `play/end` 上报会话时长。
播放停顿达到 2000 ms 时，在恢复播放或执行重度卡顿处理前发送一次 `lag`，并打印 `[Lag] Playback stalled` 日志。
每个上报接口首次收到成功响应时，
控制台会记录接口路径和 HTTP 状态码。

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
- 浏览器可提供的 WebRTC 指标因版本而异。缺少连续媒体样本时，自动档无法确认试升。
- `bottom` 是播放器逻辑档位。纯音频复用视频档提供的音轨。
- iOS Safari 没有 Battery Status API，读不到系统低电量模式；只能通过页面挂起/恢复间接处理。

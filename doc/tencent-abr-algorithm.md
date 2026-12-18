# Tencent WebRTC 自适应画质

适用于 Tencent WebRTC 的 auto 模式。Tencent HTTP-FLV、HLS 及 PPCDN 播放分别由各自的播放路径处理。

## 档位与 ICE

### 2.1 逻辑档位

`STREAM_PROFILE_TEMPLATE`定义五个逻辑档，
`QUALITY_ORDER = ['bottom', 'economic', 'standard', 'high', 'original']`。

| rank | key | 流名（`{base}`=`demo1-fwh` 为例） | 标称码率 | 画质 |
| --- | --- | --- | --- | --- |
| 0 | `bottom` | `demo1-fwh_audio` | 128 kbps (Opus) | Audio only |
| 1 | `economic` | `demo1-fwh_economic` | 400 kbps | 360p |
| 2 | `standard` | `demo1-fwh_standard` | 1000 kbps | 720p |
| 3 | `high` | `demo1-fwh_high` | 2000 kbps | 1080p |
| 4 | `original` | `demo1-fwh` | 4000 kbps | 1440p |

说明：

- 标称码率只用于展示与命名。
- 梯子由 `setStreamLadder()` / `buildStreamLadder()` 按当前 site + view 的
  `pageStreamNames` 过滤生成，每个档 `online: true`。正常情况下四个视频档都存在。
- `window.__useLegacyStreamNames` 为真时流名会从 `demo1_fwh_*` 形式转成
  `demo1-fwh_*`（`legacyStreamName()`），使用相同的逻辑档位。
- `getPreferredStreamForQuality('standard')` 显式优先 H.264 的 `standard`。
  当前模板里没有 `standard_hevc`，所以 `standard_hevc` 相关分支（HEVC 回退、
  `HEVC_BACKOFF_MS`）在本部署里是**潜伏代码**，一般不会触发。

### 2.2 audio-only 的真实播放源

`bottom` 是逻辑档位。手动选纯音频或自动降到此档时，`getAudioOnlyPlaybackStreamName()` 默认解析到 **720p（standard）流**，使用 `receiveVideo: false` 只收音频：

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

Tencent 的 720p、1080p、1440p 请求 TCP ICE，360p、纯音频请求 UDP ICE。切档按目标档重新建立连接，媒体监控按实际选中候选对的协议处理。调试时用 [Tencent-ICE] 日志核实选中协议。

## 起播与采样

Auto 优先请求 1080p 起播。1080p 不可用时回退到 720p。首次起播由切流看门狗检测。开播后由媒体质量和低电量策略决定是否降档。

main.js 在 TCPlayer 的 webrtcstats 事件上读取当前 RTCPeerConnection.getStats()。abrplayer.js 用相邻接收报告的时间戳和累计计数计算采样区间，通常约每秒采样一次。收到帧、抖动缓冲输出、解码帧、丢帧与冻结用于判断视频质量。纯音频档用抖动缓冲输出推进判断，有该指标时优先使用，否则检查接收包。播放面板继续显示现有五秒平均 FPS 和卡顿统计。

- 切换播放器、对等连接、ICE 候选对、传输协议或 RTP 报告后，重新建立基线。大于 3 秒的采样间断也会重新取样。
- 首次开播后观察 60 秒，再按播放质量升降档。后续换档或切换接收路径时，媒体样本有 4 秒稳定窗口。隐藏、暂停、起播未完成或正在切流时暂停判定。
- UDP 在接收包中出现至少 2% RTP 丢包时标记链路压力。TCP 用平均抖动缓冲延迟相对当前路径的近期基线上升超过 150 ms 辅助判断。基线按约 5 秒的时间常数更新，帧率稳定时缓冲延迟可在新水平重新稳定。两种传输都参考 ICE RTT，超过 800 ms，或超过 250 ms 且高出当前路径基线 150 ms 时计为链路压力。
- 升降档只使用实际播放和接收情况。统计中的码率可用于诊断。

## 降档

连续异常约 3 秒后，切到下一个可用的较低档位。异常包括无解码输出、明显画面冻结，或低于 24 FPS 且有平均帧率、帧到达与缓冲输出、丢帧、冻结或链路压力迹象支持。遇到签名以外参数相同的同一视频源时跳过这个档位。360p 仍不稳时进入纯音频。

缓冲或视频接收停滞超过 5 秒仍走紧急路径。通常直接回 360p，已在 360p 时进入纯音频。试升中的异常优先回到试升前档位。

## 试升与回滚

1. 当前档连续健康 25 秒且升档退避已经结束时，试升到下一个独立流源。视频要求解码至少 24 FPS、滚动 FPS 达标（若已产生）、无新的冻结，且音频缓冲输出正常（若可读）。从 1080p 升到 1440p 时，健康计时改为 120 秒，并要求这 120 秒窗口的平均 FPS 至少为 28。纯音频则要求音频有输出或接收包持续推进。链路压力会中断健康计时。
2. 新档单独建基线并等待约 4 秒。积累至少 15 秒有效观察，其中至少 12 秒健康，且最后一个样本健康，才确认试升。
3. 新档连续异常、20 秒有效观察仍未达到通过条件、前台播放约 30 秒仍无法确认，或起播失败时，回到试升前档位。连续失败后的等待时间依次是 90 秒、3 分钟和 10 分钟，确认试升后清零失败次数。

## 切流看门狗

Auto 起播和 ABR 换档由 armSwitchWatchdog() 监督。初始观察窗为 15 秒。收到媒体却没有起播时补一次 play() 并再等 10 秒。有元数据、缓冲数据或 SDK 仍发出 WebRTC 连接事件（1001–1008）时延长观察。整窗无进展时同档重连一次。试升最终失败回到原档，其它档位持续完全无媒体时沿紧急路径降档。放弃或延长观察时，播放器继续同步处理内嵌页面的起播结果计时器。

safeSwitchToStream() 解析签名地址前后检查播放器的代次。手动切换或新建连接期间，过时的签名请求结果会被丢弃。自动和手动切换都由 attachPlayer() 统一解绑并销毁旧连接，再创建新连接。

## 播放错误与后台恢复

- 纯音频若触发致命错误，按 8 秒间隔最多重连两次。收到活跃音频会取消待执行的重连并重置重连次数。
- Auto 模式下低电量且未充电时暂停试升，现有低电量上限为 720p。手动档继续由用户控制。
- 手动和后台恢复继续使用现有播放处理。满足挂起条件后，同档恢复前先尝试补一次 play()。恢复时重置停帧和缓冲基线，恢复保护期内不使用后台残留时长执行卡顿降级。

## 日志与验证

对照 [Tencent-ICE]、[Tencent-Decode]、[Lag] 和 [ABR]。在两个档位分别制造持续的媒体接收异常，验证同路径上的降档。恢复后观察一次健康试升，再对新档制造异常验证回滚与退避。切后台或替换候选对后，应重新累计样本。

自动测试覆盖 TCP 上 RTP 丢包为零时的降档、目标档确认、TCP 缓冲延迟阶跃后的稳定识别、回滚退避、纯音频恢复、手动与后台保护，以及 ICE 切换后的重置。运行 node --test test/tencent-abr-upgrade.test.cjs。

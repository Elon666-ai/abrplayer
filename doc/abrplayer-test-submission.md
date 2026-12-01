# AbrPlayer 提测说明

## 提测摘要

本次提测对象是 AbrPlayer WebRTC 播放器、AbrPlayer backend 播放签名/配置接口、管理后台展示能力，以及现场 multipusher 推出的 5 档直播流。
播放器面向弱网直播场景，核心验证目标是：在 1080P、720P HEVC、720P H.264、360P、audio 五档流之间完成可控播放和 auto 自适应升降级，并在弱网或播放异常时保持可恢复、少黑屏、不断音。

验证入口：

| 项目 | 地址 |
| --- | --- |
| 播放器 Demo | https://abrplayer.example.com/ |
| 管理后台 | https://abrplayer.example.com/dashboard/ |

本次重点验证：

- `auto` 模式根据实测带宽自动升级/降级，升级一次测速满足即可触发，降级需连续低带宽确认。
- `720P` 在浏览器支持 HEVC 时优先播放 `{siteName}_standard_hevc`，失败时回退 `{siteName}_standard`。
- 网络极差时进入 `audio` 兜底，隐藏/冻结视频画面，音频保持播放或可恢复。
- 手动选择 `1080P`、`720P`、`360P`、`audio` 均可按预期请求对应流。
- 管理后台可查看当前 `APP_ENV`、StatAPI 域名映射、流梯、ABR 阈值和健康状态。

提测通过标准摘要：

- 五档手动播放均可起播或在缺流时有明确错误/回退日志。
- auto 模式在弱网降级、网络恢复升级时行为符合阈值设计。
- 切流过程无长时间黑屏，audio only 时界面不黑屏卡死。
- Console 中可看到当前流名、质量等级、编码、分辨率、ABR 决策日志，且无持续刷屏 fatal error。
- 管理后台和播放器 Demo 均可正常打开。

测试前置条件：

- 现场 multipusher 已启动，并推送对应 `site/view` 的 5 档流。
- 腾讯云侧对应 WebRTC 播放地址可用。
- 测试浏览器允许用户点击后播放，页面不依赖自动播放。

## 1. 提测背景

`ABRPlayer.js` 是一个基于腾讯云 `TCPlayer` SDK 封装的高级 WebRTC 播放器控制器。它专为弱网环境下的直播场景设计，通过内置的自适应码率 ABR 状态机、故障自愈机制以及视觉无缝优化，解决原生 WebRTC 在网络波动时容易卡死、黑屏或画质不佳的问题。

适用场景：

- 高频互动 WebRTC 直播。
- 弱网环境播放，例如 4G/3G 切换、网络抖动、短时丢包。
- 多码率直播流的浏览器端自适应播放。

## 2. 验证环境

| 环境 | 地址 |
| --- | --- |
| 播放器 Demo | https://abrplayer.example.com/ |
| 管理后台 | https://abrplayer.example.com/dashboard/ |

说明：

- 播放器页面默认不自动播放，需要点击播放按钮。
- 管理后台用于查看 AbrPlayer 启动链接、当前 `APP_ENV`、StatAPI 域名映射、流梯、ABR 阈值和健康检查。
- 如测试环境播放失败，先确认现场 multipusher 已经开始推流，并且对应流在腾讯云侧可播放。

## 3. 本次提测范围

### 3.1 现场推流定制

multipusher 推 5 档流到腾讯云直播：

| 前端质量 | 流名规则 | 编码 | 目标码率 | 说明 |
| --- | --- | --- | --- | --- |
| 1080P | `{siteName}` | H.264 | 2000 kbps | 最高画质 |
| 720P HEVC | `{siteName}_standard_hevc` | HEVC | 600 kbps | 720P 优选流，浏览器支持 HEVC 时优先使用 |
| 720P H.264 | `{siteName}_standard` | H.264 | 1000 kbps | 720P 回退流 |
| 360P | `{siteName}_economic` | H.264 + AAC | 400 kbps + 128 kbps audio | 低带宽视频流；audio 档也复用这一路并禁用/隐藏 video |

最高档流名是 `{siteName}`，没有 `_high` 后缀。这是为了兼容原来的OBS单一推流场景。

### 3.2 播放器前端能力

播放器提供 5 个质量选项：

| 前端选项 | 行为 |
| --- | --- |
| `auto` | 根据实测网速自动选择，并支持自动升级/降级 |
| `1080P` | 手动播放最高档 `{siteName}` |
| `720P` | 手动播放 720P；支持 HEVC 时优先 `{siteName}_standard_hevc`，否则使用 `{siteName}_standard` |
| `360P` | 手动播放 `{siteName}_economic` |
| `audio` | 手动播放 `{siteName}_economic` 的音频，禁用/隐藏 video，作为最差网络兜底 |

720P 特别说明：

- 同一个 720P 质量等级包含两个流：HEVC 和 H.264。
- 浏览器支持 HEVC 时优先 HEVC。
- HEVC 播放失败时 fallback 到 H.264。

audio 兜底说明：
- audio 用于网络最坏的情况。
- 只有音频，无视频。
- 播放器会隐藏 video，并保留/冻结最后视频画面作为cover，改善用户体验。

## 4. 当前 ABR 策略

> **注意：本节阈值是旧快照，已与代码不一致。** 当前实现的完整算法见
> [`tencent-abr-algorithm.md`](./tencent-abr-algorithm.md)。

当前代码实现的阈值如下：

```javascript
const UPGRADE_THRESHOLDS_KBPS = {
  bottom: 300,
  economic: 600,
  standard: 1500
};

const DOWNGRADE_THRESHOLDS_KBPS = {
  bottom: 100,
  economic: 250,
  standard: 500,
  high: 1200
};
```

策略说明：

- 升级：一次测速满足阈值即可升级。
- 降级：连续 3 次低于降级阈值才降级。
- 切流冷却时间：50 秒。
- 升级后 15 秒内如果出现异常，会回滚并进入升级 backoff。
- standard 与 standard_hevc 共用 standard 质量等级阈值。
- 当前测速资源为同源静态文件 `NIOES8001.jpeg`。

## 5. 测试账号和入口参数

播放器 URL 参数示例：

```text
https://abrplayer.example.com/?site=studio_demo1&view=fwh&quality=auto
https://abrplayer.example.com/?site=studio_demo2&view=fwv&quality=720P
```

Site/View 联动：

| Site name | 默认 View name | 可选 View name | 基础流名 |
| --- | --- | --- | --- |
| `studio_demo1` | `fwh` | `fwh`, `fwv` | `demo1-fwh` / `demo1-fwv` |
| `studio_demo2` | `fwv` | `fwv`, `fwh` | `demo2-fwv` / `demo2-fwh` |

## 6. 测试重点

### 6.1 基础播放

| 编号 | 测试点 | 预期结果 |
| --- | --- | --- |
| P0-01 | 打开播放器 Demo | 页面正常加载，显示 Site/View/quality 选择器 |
| P0-02 | 选择 `auto` 后点击播放 | 能正常起播，控制台输出当前流、质量、编码、分辨率 |
| P0-03 | 选择 `1080P` 播放 | 播放 `{siteName}`，分辨率应为 1080P 档 |
| P0-04 | 选择 `720P` 播放 | 支持 HEVC 的浏览器优先播放 `{siteName}_standard_hevc`；不支持时播放 `{siteName}_standard` |
| P0-05 | 选择 `360P` 播放 | 播放 `{siteName}_economic`，分辨率为 360P 档 |
| P0-06 | 选择 `audio` 播放 | 只有音频，video stop |

### 6.2 720P HEVC/H.264 兼容

| 编号 | 测试点 | 预期结果 |
| --- | --- | --- |
| P1-01 | Chrome/Edge 支持 HEVC 场景选择 720P | 优先请求 `{siteName}_standard_hevc` |
| P1-02 | 不支持 HEVC 的浏览器选择 720P | 请求 `{siteName}_standard` |
| P1-03 | HEVC 播放失败 | 自动 fallback 到 H.264 standard，不应卡死 |

建议查看 Console 日志：

```text
[Player] playing stream=..., quality=standard, codec=HEVC/H264, resolution=...
```

### 6.3 Auto ABR 升降级

> 阈值与确认次数以 [`tencent-abr-algorithm.md`](./tencent-abr-algorithm.md) 为准；
> 下表只给测试用例，不描述完整规则。

| 编号 | 测试点 | 预期结果 |
| --- | --- | --- |
| P0-07 | auto 模式下弱网 | 带宽持续低时自动降级 |
| P0-08 | auto 模式下网络恢复 | 一次测速满足升级阈值后可升级 |
| P1-04 | high 档网络降到 1200 kbps 以下 | 连续低带宽后从 1080P 降级 |
| P1-05 | standard 档网络降到 500 kbps 以下 | 连续低带宽后降到 360P |
| P1-06 | economic 档网络降到 250 kbps 以下 | 连续低带宽后降到 audio |

建议观察 Console 日志：

```text
[BW] Available bandwidth probe result: ...
[ABR] Downgrade probe low ...
[ABR] DOWNGRADE triggered ...
[ABR] UPGRADE triggered ...
```

### 6.4 audio 兜底

| 编号 | 测试点 | 预期结果 |
| --- | --- | --- |
| P0-09 | 手动选择 audio | 只有音频，无视频播放 |
| P1-07 | auto 降级到 audio | 播放器隐藏 video，保留最后画面或无视频 |
| P1-08 | audio 流播放异常 | 不继续向下拉黑兜底流，播放器保持可恢复状态 |

### 6.5 视觉切流体验

| 编号 | 测试点 | 预期结果 |
| --- | --- | --- |
| P1-09 | auto 模式触发切流 | 切流时不应长时间黑屏 |
| P1-10 | 视频流切换到 audio | 画面冻结/隐藏 video，音频继续 |
| P1-11 | audio 恢复到视频流 | 视频画面恢复显示 |

### 6.6 管理后台

| 编号 | 测试点 | 预期结果 |
| --- | --- | --- |
| P1-12 | 打开 `/dashboard/` | 后台正常显示 AbrPlayer、Multipusher、Health 三个页签 |
| P1-13 | 查看 APP_ENV | 显示当前环境和对应 StatAPI 域名 |
| P1-14 | 修改环境域名 | 保存后列表刷新，播放器后续使用新域名 |
| P1-15 | Health 检查 | AbrPlayer backend health 和选中 StatAPI health 可检查 |

## 7. 建议测试浏览器

| 平台 | 浏览器 | 重点 |
| --- | --- | --- |
| Windows | Chrome 最新版 | HEVC 能力、auto 升降级、1080P/720P/360P/audio |
| Windows | Edge 最新版 | HEVC 能力、720P 优选 HEVC |
| macOS | Safari | HEVC 支持差异、播放兼容 |
| Android | Chrome | 移动端布局、弱网切换 |
| iOS | Safari | 移动端布局、音频兜底、HEVC 支持差异 |

## 8. 提测通过标准

本次提测建议满足以下条件后通过：

- 手动 1080P、720P、360P、audio 均可起播。
- 支持 HEVC 的浏览器选择 720P 时优先 HEVC；不支持时自动 H.264。
- auto 模式可根据网络变化触发降级和升级。
- 网络极差时可以降到 audio 兜底，实际复用 360P 音频且播放器不黑屏卡死。
- 切流过程无长时间黑屏，audio only 时 video 停止显示。
- 管理后台可查看和维护 `APP_ENV` 与 StatAPI 域名。
- Console 中无持续刷屏的 fatal error。

## 9. 已知注意事项

- WebRTC 切流是 hard switch，即销毁旧连接后重建新连接；视觉上通过冻结最后一帧降低黑屏感，不是 0ms 无缝切换。
- auto 模式依赖浏览器侧测速和播放器统计，实测结果可能与真实 WebRTC 链路存在差异。
- 如现场 multipusher 未推某一档流，手动选择该档会播放失败或触发回退。
- 当前管理后台不提供远程控制 multipusher 的能力。

## 10. 问题反馈建议

反馈问题时请提供：

- 播放器 URL。
- Site name、View name、quality 选择。
- 浏览器和系统版本。
- Console 日志，尤其是 `[Player]`、`[ABR]`、`[BW]`、`[Player Error]`。
- 是否正在推对应 5 档流。
- 复现时网络环境，例如 Wi-Fi、4G、弱网工具限速参数。

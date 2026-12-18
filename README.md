# abrplayer

AbrPlayer 支持腾讯和 PPCDN 线路，以及 WebRTC、HTTP-FLV 和 HLS 播放。腾讯 WebRTC 根据当前播放质量自动选择画质，PPCDN 由其 SDK 选择档位。

**Online Player**: [https://abrplayer.pp-cdn.org/](https://abrplayer.pp-cdn.org/)

## 目录

| 路径 | 说明 |
| --- | --- |
| [`abrplayer/`](abrplayer/) | 播放器页面（`index.html` + `js/v3/*` + `js/ppcdn/*`） |
| [`abrplayer/abrplayer-readme.md`](abrplayer/abrplayer-readme.md) | 部署、档位、ABR 参数与页面用法 |
| [`doc/tencent-abr-algorithm.md`](doc/tencent-abr-algorithm.md) | Tencent 线路 ABR 算法完整说明（接收统计、升降档、回滚） |
| [`doc/abrplayer-test-submission.md`](doc/abrplayer-test-submission.md) | 提测说明与测试用例 |

## 快速开始

`abrplayer/` 是纯静态站点，把整个目录放到 Web 服务器即可；本地可用静态服务器打开 `abrplayer/index.html`。自动选流需要在同源提供播放器使用的 `/api/` 接口。

- 脚本加载顺序必须是 `utils.js` → `abrplayer.js` → `main.js`。
- 播放统计地址使用 `example.com` 示例域名。部署时在 `utils.js` 的 `STATAPI_BASE_URLS` 配置实际地址。
- 更新脚本后请同步更新 `index.html` 里的缓存串（`?v=`）。

## 测试

在仓库根目录运行 `node --test test/*.test.cjs`。

## 说明

本仓库只包含 AbrPlayer 前端播放器与相关文档，不包含 backend、multipusher、statapi 等其它组件。

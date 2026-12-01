# abrplayer

AbrPlayer WebRTC 播放器：基于腾讯云 TCPlayer 的多档位直播播放页，带客户端 ABR 自动升降档，另含 ppcdn 线路（`pplayer-sdk.js` 内置 ABR）。

## 目录

| 路径 | 说明 |
| --- | --- |
| [`abrplayer/`](abrplayer/) | 播放器页面（`index.html` + `js/v3/*` + `js/ppcdn/*`） |
| [`abrplayer/abrplayer-readme.md`](abrplayer/abrplayer-readme.md) | 部署、档位、ABR 参数与页面用法 |
| [`doc/tencent-abr-algorithm.md`](doc/tencent-abr-algorithm.md) | Tencent 线路 ABR 算法完整说明（阈值、状态机、时序、已知边界） |
| [`doc/abrplayer-test-submission.md`](doc/abrplayer-test-submission.md) | 提测说明与测试用例 |

## 快速开始

`abrplayer/` 是纯静态站点，把整个目录放到 Web 服务器即可；本地可用任意静态服务器打开 `abrplayer/index.html`。

- 脚本加载顺序必须是 `utils.js` → `abrplayer.js` → `main.js`。
- 带宽探针使用同源的 `NIOES8001.jpeg`，部署时需一并上传。
- 更新脚本后请同步更新 `index.html` 里的缓存串（`?v=`）。

## 说明

本仓库只包含 AbrPlayer 前端播放器与相关文档，不包含 backend、multipusher、statapi 等其它组件。

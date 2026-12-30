# 视频下载器

[GitHub Pages 预览](https://cxcboss.github.io/home/data/video-downloader/v3/) · [原版](https://cxcboss.github.io/home/data/video-downloader/)

粘贴公开且获准保存的链接或含链接的分享文案，点「下载」。支持连续粘贴、去重和逐项重试保存。浏览器可能提示允许多个文件下载。

## 运行方式

- Pages 只运行网页。X 的公开帖子编号交给 [FxEmbed](https://github.com/FxEmbed/FxEmbed/wiki/Status-Fetch-API) 查询，浏览器从 video.twimg.com 读取最高分辨率的 MP4。普通 HTTPS 直链需允许跨域读取。直下每个文件最多 256 MiB，使用 [Mediabunny](https://github.com/Vanilagy/mediabunny) 检查视频轨和音轨。
- TikTok 使用 TikWM 查询公开作品的高清和备用地址，抖音用自建 Cloudflare Worker 打开公开分享页，读取页面提供的视频地址。短链会先由 Worker 尝试展开。这两个平台的 Worker 接口不保存或转发视频正文，浏览器直接下载媒体并检查音视频轨。只向解析服务发送清理后的链接，不发送原始分享文案、查询跟踪参数和 Cookie。Cloudflare Browser Run 免费额度及平台限制会影响可用性。Worker 的代码在 resolver/，使用 Wrangler 在此目录部署。部署到其他地址时同步修改 public/app.js 中的两个 Worker 地址。
- B 站先尝试公开播放页和分轨接口，按分辨率、帧率选择画面，同时取 AAC 音轨。第一分 P 在接口不可用时会将仅含 BV 号的标准链接交给星之阁查询有声 MP4，核对 BV 号、CID 和 B 站媒体域名。备用文件可能比原始画质低。Cloudflare Worker 在请求内传输文件，不持久化。浏览器用 Mediabunny 直接封装分轨，不重新编码。单条音视频合计最多 240 MiB，部分手机内存不足时可处理的文件更小。
- YouTube 优先尝试公开页面的音视频分轨或有声 MP4。未提供直链时，将仅含视频编号的 youtu.be 链接交给 [FreeAPI](https://freeapi.pro/alldl) 查询备用 MP4，验证视频编号或缩略图编号和来源域名后通过 Worker 读取。备用接口不一定提供多个清晰度。网页检查文件长度、画面、音轨和尾部数据，再请求保存。需要登录验证、服务限流、接口变动、无公开文件等情况可能无法下载。页面不会请求账号 Cookie。无链接且无视频编号的纯口令无法解析。
- public/app.js 的 cloud 留空使用上述免费网页路径，选填独立的容器服务地址后可用 yt-dlp 处理 B 站、YouTube 及其他平台的备用下载。
- 本机使用 Node.js 22.13+、yt-dlp（含默认组件）、FFmpeg 和 ffprobe。执行 `npm start` 后打开 http://127.0.0.1:3001/ 。默认仅监听本机。
- 服务按可获取的分辨率、帧率等排序，使用 bv*+ba/b，优先保留原始编码和有声 MP4。必要时用 FFmpeg 合并，无法无损封装 MP4 时保留原容器。ffprobe 检查文件时长、画面和音轨，不能保证原音轨有可听内容。服务端单个文件上限 1 GiB，处理限时 20 分钟，文件生成后约 15 分钟过期。平台向访客开放的最高画质可能低于会员画质。

## 云端部署

[使用 Render Blueprint](https://dashboard.render.com/blueprint/new?repo=https://github.com/cxcboss/youtube-downloader) 创建单实例 Docker Web Service。render.yaml 使用免费计划，部署前检查工作区费用和额度，休眠唤醒需要等待。部署成功后确认 /healthz 返回版本 3，再把 HTTPS 服务源填入 public/app.js 的 cloud，复制 public/ 下的网页文件（不含测试片）到 home 仓库的 data/video-downloader/v3/ 发布。

云端只开放 API，允许来自 https://cxcboss.github.io 的浏览器调用。来源检查不等同于身份验证，公开服务应在入口限制流量和带宽。服务端拒绝任意直链、跨平台短链跳转和自定义命令，不接收用户 Cookie。文件地址包含临时凭据，勿转发或记录到公开日志。

## 测试

`npm test` 运行解析和接口测试，使用本机生成的 1080p、360p 及独立测试音轨验证自动选流、合并、缺失音轨拒绝和文件传输。测试不会下载平台作品。修改 probe.mjs 后用 `npm ci && npm run build` 重新生成 public/probe.js。Docker 构建和服务健康检查由 GitHub Actions 运行。

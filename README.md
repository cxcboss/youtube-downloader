# 视频下载器

原 `youtube-downloader` 项目的 v2 功能升级，保留原版深色 Material 3 界面与操作。在线入口与陈信成的应用下载中心共用 GitHub Pages：

**https://cxcboss.github.io/home/data/video-downloader/**

## 三种下载方法

- **浏览器直下**：粘贴可公开访问且允许跨域读取的 HTTPS MP4 / WebM / MOV / MKV / M4V / OGV 文件链接，原文件保存、不转码（单文件 256 MB 内存保护；超大文件可直接打开来源）。包含的音频也必须有下载授权。CORS、重定向与平台限制不会绕过。
- **本机引擎**：识别抖音、X/Twitter、TikTok、YouTube、哔哩哔哩常见详情页/短链接，调用本机安装的 yt-dlp，默认最高分辨率的独立无音频视频流。用户明确拥有音频授权后可选择原声，使用 FFmpeg 合并到 MKV（或保留来源本身的容器），不会将不同容器伪装成 MP4。并非每个公开播放链接都提供合法可下载的格式。登录、私密、DRM、付费或平台明确限制时停止。
- **官方保存**：提供本人的创作者中心、原视频或官方帮助入口；官方方式由平台决定可用性和画质，不假装已下载。

GitHub Pages 只提供前端。平台解析不是 GitHub 的服务端功能。无需第三方解析网、不传浏览器 Cookie、不配置任意代理。不会把地址交给不明解析服务。

## 本机引擎（可选）

要求 Node.js 20+、官方 yt-dlp、FFmpeg（仅合并原声需要）。无需 npm 依赖。

macOS（已安装 Homebrew）：

```bash
brew install node yt-dlp ffmpeg
git clone https://github.com/cxcboss/youtube-downloader.git
cd youtube-downloader
npm start
```

Windows / Linux：按 [Node.js](https://nodejs.org/)、[yt-dlp](https://github.com/yt-dlp/yt-dlp#installation)、[FFmpeg](https://ffmpeg.org/download.html) 的官方安装方式安装软件，然后在项目目录运行 `npm start`。如果 yt-dlp 平台解析规则需要官方额外运行时，按它的官方指南操作；本工具不会自动安装软件或下载挑战破解脚本。

在运行引擎的同一台电脑打开在线入口，点“引擎设置”，复制终端中的临时配对码（每次启动重新生成）。若 Chromium 本地网络访问权限或其他浏览器设定阻止在线页面访问回环地址，可直接访问 http://127.0.0.1:3001/ 使用同一界面。移动端可使用无需安装的直接文件/官方模式；桌面本机引擎不提供跨设备 LAN 服务。

## 安全和可维护性

- 使用固定参数数组 `spawn(..., {shell:false})` 替代旧实现对用户 URL 的 shell 插值。
- 引擎仅绑定回环地址、校验 Host 与 Origin；配对码在内存中使用，不写到 URL、仓库或浏览器持久存储。
- API v2 POST 创建任务；服务端生成任务 ID，私有临时目录、单任务处理、限量队列、进程取消和最长运行时间，形成可信的完成状态。
- 视频生成后使用独立不可猜测的临时下载凭据；终止任务清理临时文件，完成后的文件可重复保存直至 30 分钟过期，停止引擎时清理。
- 默认仅下载独立视频流，音源另需授权，且不使用私密 Cookie 或访问凭据。源码中没有用户私密链接、账号信息或默认 API 密钥。
- 不支持旧版 `/api/download` 等易被跨站触发的接口，请同时更新前端与引擎。

## 验收

```bash
npm test
```

测试使用自制无音轨 `public/sample.mp4`（320×180，2 秒）与替身进程覆盖链接解析、格式策略、错误、授权、队列、取消、CORS、配对、文件实际返回和重复保存。不从第三方平台获取受保护的媒体，故不把替身进程的验证当平台实测。设置 → 本机引擎 → 安装与帮助 → 静音示例，可直接验证浏览器原文件保存。各平台行为受公开授权、当前解析器与网络影响，不承诺所有详情页可下载。旧版 UI 与 API 不再兼容，原版本仍可从 Git 历史查看。

MIT

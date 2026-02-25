# YouTube 视频下载器

一个简洁美观的 YouTube 视频下载网站，支持批量下载和多种清晰度选择。

## 功能特点

- 🎨 **Material Design 3** - 现代化暗色主题界面
- 📥 **批量下载** - 支持多个链接同时下载，自动去重
- 🎬 **多清晰度** - 支持最高画质、1080p、720p、480p、360p 及仅音频
- 📊 **实时进度** - 下载进度条实时显示
- ⚡ **自动合并** - 使用 ffmpeg 自动合并音视频流
- 📱 **响应式设计** - 完美适配移动端

## 技术栈

- **前端**: HTML5, CSS3, JavaScript (原生)
- **后端**: Node.js, Express
- **下载工具**: yt-dlp, ffmpeg

## 安装

### 前置要求

```bash
# 安装 yt-dlp
brew install yt-dlp

# 安装 ffmpeg
brew install ffmpeg

# 安装 Node.js 依赖
npm install
```

## 运行

```bash
npm start
```

服务器将在 `http://localhost:3001` 启动。

## 使用方法

1. 粘贴 YouTube 视频链接（支持多个链接，每行一个）
2. 按回车键或点击"开始下载"
3. 等待下载完成，浏览器会自动弹出下载窗口

## 文件命名

下载的文件按时间命名，格式为：`YYMMDD_HHMMSS_毫秒.mp4`

例如：`260226_143025_123.mp4`

## 项目结构

```
├── server.js           # 后端服务器
├── package.json        # 项目配置
├── public/
│   └── index.html      # 前端页面
└── tmp/                # 临时文件目录
```

## API 接口

| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/info` | GET | 获取视频信息 |
| `/api/download` | GET | 下载视频 |
| `/api/progress/:id` | GET | 获取下载进度 (SSE) |
| `/api/file/:id` | GET | 获取下载完成的文件 |

## License

MIT

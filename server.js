const express = require('express');
const cors = require('cors');
const { spawn, exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = 3001;

const tmpDir = path.join(__dirname, 'tmp');
if (!fs.existsSync(tmpDir)) {
    fs.mkdirSync(tmpDir);
}

const downloadProgress = new Map();

app.use(cors());
app.use(express.json());
app.use(express.static('public'));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/api/info', async (req, res) => {
    const url = req.query.url;
    
    if (!url) {
        return res.status(400).json({ error: '请提供视频链接' });
    }

    try {
        const info = await getVideoInfo(url);
        res.json(info);
    } catch (error) {
        console.error('Error:', error);
        res.status(500).json({ error: error.message || '获取视频信息失败' });
    }
});

app.get('/api/progress/:id', (req, res) => {
    const { id } = req.params;
    
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    
    let lastProgress = null;
    
    const sendProgress = () => {
        const progress = downloadProgress.get(id);
        if (progress && JSON.stringify(progress) !== JSON.stringify(lastProgress)) {
            lastProgress = progress;
            res.write(`data: ${JSON.stringify(progress)}\n\n`);
            
            if (progress.status === 'ready' || progress.status === 'error') {
                res.end();
                if (progress.status === 'error') {
                    downloadProgress.delete(id);
                }
            }
        }
    };
    
    const interval = setInterval(sendProgress, 200);
    sendProgress();
    
    req.on('close', () => {
        clearInterval(interval);
    });
});

app.get('/api/download', async (req, res) => {
    const { url, format, id } = req.query;
    
    if (!url) {
        return res.status(400).json({ error: '请提供视频链接' });
    }

    const downloadId = id || crypto.randomBytes(4).toString('hex');
    
    downloadProgress.set(downloadId, { status: 'preparing', progress: 0, message: '准备下载...' });
    
    try {
        const info = await getVideoInfo(url);
        const now = new Date();
        const timestamp = (now.getFullYear() % 100).toString().padStart(2, '0') +
            (now.getMonth() + 1).toString().padStart(2, '0') +
            now.getDate().toString().padStart(2, '0') + '_' +
            now.getHours().toString().padStart(2, '0') +
            now.getMinutes().toString().padStart(2, '0') +
            now.getSeconds().toString().padStart(2, '0') + '_' +
            now.getMilliseconds().toString().padStart(3, '0');
        const filename = `${timestamp}.mp4`;
        const outputPath = path.join(tmpDir, `${downloadId}.mp4`);
        
        downloadProgress.set(downloadId, { status: 'downloading', progress: 0, message: '正在下载视频...', filename });
        
        let formatArg;
        if (format) {
            formatArg = `${format}+bestaudio/best`;
        } else {
            formatArg = 'bestvideo+bestaudio/best';
        }
        
        const ytDlp = spawn('yt-dlp', [
            '-f', formatArg,
            '--merge-output-format', 'mp4',
            '-o', outputPath,
            '--no-playlist',
            '--progress',
            '--newline',
            '--prefer-ffmpeg',
            url
        ]);
        
        let stderrOutput = '';
        
        ytDlp.stdout.on('data', (data) => {
            const output = data.toString();
            const progressMatch = output.match(/(\d+\.?\d*)%/);
            if (progressMatch) {
                const progress = parseFloat(progressMatch[1]);
                downloadProgress.set(downloadId, { 
                    status: 'downloading', 
                    progress: Math.min(progress, 99),
                    message: `下载中 ${progress.toFixed(1)}%`,
                    filename
                });
            }
        });
        
        ytDlp.stderr.on('data', (data) => {
            stderrOutput += data.toString();
            const output = data.toString();
            const progressMatch = output.match(/(\d+\.?\d*)%/);
            if (progressMatch) {
                const progress = parseFloat(progressMatch[1]);
                downloadProgress.set(downloadId, { 
                    status: 'downloading', 
                    progress: Math.min(progress, 99),
                    message: `下载中 ${progress.toFixed(1)}%`,
                    filename
                });
            }
            
            if (output.includes('Merging') || output.includes('merging')) {
                downloadProgress.set(downloadId, { 
                    status: 'merging', 
                    progress: 99,
                    message: '正在合并音视频...',
                    filename
                });
            }
        });
        
        ytDlp.on('error', (err) => {
            console.error('yt-dlp error:', err);
            downloadProgress.set(downloadId, { status: 'error', progress: 0, message: '下载失败: ' + err.message });
            if (fs.existsSync(outputPath)) {
                try { fs.unlinkSync(outputPath); } catch(e) {}
            }
            if (!res.headersSent) {
                res.status(500).json({ error: '下载失败: ' + err.message });
            }
        });
        
        ytDlp.on('close', (code) => {
            if (code !== 0) {
                console.error('yt-dlp failed with code', code, ':', stderrOutput);
                downloadProgress.set(downloadId, { status: 'error', progress: 0, message: '下载失败' });
                if (fs.existsSync(outputPath)) {
                    try { fs.unlinkSync(outputPath); } catch(e) {}
                }
                if (!res.headersSent) {
                    res.status(500).json({ error: '下载失败' });
                }
                return;
            }
            
            if (!fs.existsSync(outputPath)) {
                console.error('Output file not found:', outputPath);
                downloadProgress.set(downloadId, { status: 'error', progress: 0, message: '文件生成失败' });
                if (!res.headersSent) {
                    res.status(500).json({ error: '文件生成失败' });
                }
                return;
            }
            
            const stat = fs.statSync(outputPath);
            console.log(`Download complete: ${outputPath}, size: ${stat.size}`);
            
            downloadProgress.set(downloadId, { 
                status: 'ready', 
                progress: 100, 
                message: '准备就绪',
                filename: filename,
                downloadUrl: `/api/file/${downloadId}`,
                size: stat.size
            });
            
            res.json({ 
                success: true, 
                downloadUrl: `/api/file/${downloadId}`,
                filename: filename 
            });
        });
        
        req.on('close', () => {
            ytDlp.kill();
        });
        
    } catch (error) {
        console.error('Download error:', error);
        downloadProgress.set(downloadId, { status: 'error', progress: 0, message: error.message || '下载失败' });
        if (!res.headersSent) {
            res.status(500).json({ error: error.message || '下载失败' });
        }
    }
});

app.get('/api/file/:id', (req, res) => {
    const { id } = req.params;
    const outputPath = path.join(tmpDir, `${id}.mp4`);
    
    console.log('File request for:', outputPath);
    
    if (!fs.existsSync(outputPath)) {
        console.log('File not found:', outputPath);
        return res.status(404).json({ error: '文件不存在或已过期' });
    }
    
    const progress = downloadProgress.get(id);
    const filename = progress?.filename || 'video.mp4';
    const stat = fs.statSync(outputPath);
    
    console.log('Serving file:', filename, 'size:', stat.size);
    
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', stat.size);
    
    const fileStream = fs.createReadStream(outputPath);
    fileStream.pipe(res);
    
    fileStream.on('end', () => {
        try { 
            fs.unlinkSync(outputPath); 
            downloadProgress.delete(id);
        } catch(e) {}
    });
});

function getVideoInfo(url) {
    return new Promise((resolve, reject) => {
        const command = `yt-dlp --dump-json "${url}"`;
        
        exec(command, { maxBuffer: 1024 * 1024 * 10 }, (error, stdout, stderr) => {
            if (error) {
                console.error('yt-dlp error:', stderr);
                reject(new Error('无法获取视频信息，请检查链接是否有效'));
                return;
            }
            
            try {
                const info = JSON.parse(stdout);
                const formats = info.formats || [];
                
                const videoFormats = formats
                    .filter(f => f.vcodec !== 'none' && f.acodec !== 'none' && f.url)
                    .map(f => ({
                        format_id: f.format_id,
                        ext: f.ext,
                        resolution: f.resolution || `${f.width}x${f.height}`,
                        filesize: f.filesize || f.filesize_approx,
                        url: f.url,
                        quality: f.height || 0
                    }))
                    .sort((a, b) => b.quality - a.quality);
                
                const audioOnlyFormats = formats
                    .filter(f => f.vcodec === 'none' && f.acodec !== 'none' && f.url)
                    .map(f => ({
                        format_id: f.format_id,
                        ext: f.ext,
                        abr: f.abr,
                        filesize: f.filesize || f.filesize_approx,
                        url: f.url
                    }));

                resolve({
                    title: info.title,
                    thumbnail: info.thumbnail,
                    duration: info.duration,
                    uploader: info.uploader,
                    view_count: info.view_count,
                    formats: videoFormats.slice(0, 10),
                    audioFormats: audioOnlyFormats.slice(0, 5)
                });
            } catch (e) {
                reject(new Error('解析视频信息失败'));
            }
        });
    });
}

setInterval(() => {
    try {
        const files = fs.readdirSync(tmpDir);
        const now = Date.now();
        files.forEach(file => {
            const filePath = path.join(tmpDir, file);
            try {
                const stat = fs.statSync(filePath);
                if (now - stat.mtimeMs > 3600000) {
                    fs.unlinkSync(filePath);
                    downloadProgress.delete(file.replace('.mp4', ''));
                }
            } catch(e) {}
        });
    } catch(e) {}
}, 600000);

app.listen(PORT, () => {
    console.log(`服务器运行在 http://localhost:${PORT}`);
    console.log('请确保已安装 yt-dlp 和 ffmpeg: brew install yt-dlp ffmpeg');
});

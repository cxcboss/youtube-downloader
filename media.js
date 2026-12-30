'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { classify } = require('./public/core.js');

const shortHosts = new Set(['v.douyin.com', 'b23.tv', 'vm.tiktok.com', 'vt.tiktok.com']);
async function expand(item, get = fetch) {
  for (let i = 0; i < 5; i++) {
    const u = new URL(item.url);
    if (!shortHosts.has(u.hostname) && !u.pathname.startsWith('/t/')) return item.url;
    const r = await get(item.url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      },
    });
    await r.body?.cancel();
    const location = r.headers.get('location');
    if (!location || r.status < 300 || r.status >= 400) throw Error('短链接无法展开');
    const dest = classify(new URL(location, item.url).href);
    if (dest.kind !== 'platform' || dest.platform !== item.platform) throw Error('无效的短链接');
    item = dest;
  }
  throw Error('短链接跳转次数过多');
}

function downloadArgs(url) {
  return [
    '--ignore-config',
    '--no-cookies',
    '--no-cookies-from-browser',
    '--no-cache-dir',
    '--no-playlist',
    '--playlist-items',
    '1',
    '--match-filters',
    '!is_live & !has_drm',
    '--use-extractors',
    'youtube,twitter,douyin,bilibili,tiktok',
    '--no-remote-components',
    '--js-runtimes',
    'node',
    '--no-mtime',
    '--no-color',
    '--no-overwrites',
    '--abort-on-unavailable-fragments',
    '--socket-timeout',
    '15',
    '--retries',
    '2',
    '--fragment-retries',
    '2',
    '--max-filesize',
    '1G',
    '--format',
    'bv*+ba/b',
    '--format-sort-force',
    '--format-sort',
    'res,fps,hdr,vbr,abr',
    '--merge-output-format',
    'mp4/mkv',
    '--progress',
    '--newline',
    '--progress-template',
    'download:DL %(progress._percent_str)s',
    '--output',
    'video.%(ext)s',
    '--',
    url,
  ];
}
function publicError(msg) {
  if (/drm|protected content/i.test(msg)) return '视频受保护';
  if (
    /login|sign.?in|cookies|confirm|captcha|private|restricted|403|429|forbidden|premium|members.?only/i.test(
      msg,
    )
  )
    return '平台限制或需要登录';
  if (/max.filesize|larger than/i.test(msg)) return '文件过大';
  if (/requested format|no video formats/i.test(msg)) return '没有可下载的有声视频';
  return '视频暂时无法下载';
}
function run(command, args, job, signal, onData) {
  return new Promise((resolve, reject) => {
    const proc = spawn(command, args, {
      cwd: job.dir,
      shell: false,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, HOME: job.dir, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
    });
    let out = '',
      err = '';
    const abort = () => {
      if (proc.pid)
        try {
          process.kill(-proc.pid, 'SIGKILL');
        } catch {}
    };
    if (signal.aborted) abort();
    signal.addEventListener('abort', abort, { once: true });
    proc.stdout.on('data', (d) => {
      out = (out + d).slice(-65536);
      onData?.(d.toString());
    });
    proc.stderr.on('data', (d) => {
      err = (err + d).slice(-4096);
    });
    proc.on('error', () => reject(Error('下载组件不可用')));
    proc.on('close', (code) => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) reject(Error('资源超限或超时'));
      else if (code !== 0) reject(Error(publicError(err)));
      else resolve(out);
    });
  });
}
async function verify(job, signal, remux = true) {
  const files = fs.readdirSync(job.dir).filter((n) => /^video\.(mp4|mkv|webm|mov|m4v)$/.test(n));
  if (files.length !== 1) throw Error('未生成完整的视频');
  const file = path.join(job.dir, files[0]);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || !stat.size || stat.size > 1024 ** 3) throw Error('视频为空或超过 1 GB');
  const data = await run(
    'ffprobe',
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-show_entries',
      'stream=codec_type,codec_name,codec_tag_string,width,height,channels:stream_disposition=attached_pic:format=duration',
      '-of',
      'json',
      file,
    ],
    job,
    signal,
  );
  const { streams = [], format } = JSON.parse(data);
  const v = streams.find(
    (s) => s.codec_type === 'video' && s.width && s.height && !s.disposition?.attached_pic,
  );
  if (!v || !(Number(format?.duration) > 0)) throw Error('视频不完整');
  if (!streams.some((s) => s.codec_type === 'audio' && s.channels > 0)) throw Error('视频缺少音轨');
  const ext = path.extname(file);
  const hevc = v.codec_name === 'hevc';
  if (remux && (ext !== '.mp4' || (hevc && v.codec_tag_string !== 'hvc1'))) {
    const output = path.join(job.dir, 'ready.mp4');
    try {
      await run(
        'ffmpeg',
        [
          '-v',
          'error',
          '-nostdin',
          '-protocol_whitelist',
          'file',
          '-i',
          file,
          '-map',
          '0:V:0',
          '-map',
          '0:a:0',
          '-c',
          'copy',
          ...(hevc ? ['-tag:v', 'hvc1'] : []),
          '-movflags',
          '+faststart',
          output,
        ],
        job,
        signal,
      );
    } catch (e) {
      fs.rmSync(output, { force: true });
      if (signal.aborted) throw e;
      // A valid original container is preferable to transcoding or losing a track.
    }
    if (fs.existsSync(output)) {
      fs.rmSync(file);
      fs.renameSync(output, path.join(job.dir, 'video.mp4'));
      return verify(job, signal, false);
    }
  }
  return {
    file,
    size: stat.size,
    name: job.item.platform + '-' + job.id.slice(0, 8) + ext,
    width: v.width,
    height: v.height,
  };
}
async function download(job, signal) {
  const url = await expand(job.item);
  await run('yt-dlp', downloadArgs(url), job, signal, (text) => {
    const m = text.match(/DL\s+([.\d]+)%/);
    if (m) job.message = '正在下载 ' + Math.floor(Number(m[1])) + '%';
    if (text.includes('[Merger]')) job.message = '正在合并音视频…';
  });
}
module.exports = { expand, downloadArgs, publicError, download, verify };

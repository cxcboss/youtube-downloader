'use strict';
const form = document.querySelector('form'),
  input = form.querySelector('textarea');
const button = form.querySelector('button'),
  statusLine = document.querySelector('output');
// Set to the HTTPS origin of this project's service after deployment.
const cloud = '';
const backend = ['127.0.0.1', 'localhost'].includes(location.hostname) ? location.origin : cloud;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const notify = (message, error = false) => {
  statusLine.textContent = message;
  statusLine.toggleAttribute('data-error', error);
};
input.addEventListener('input', () => {
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 'px';
  if (!button.disabled) notify('');
});
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) {
    e.preventDefault();
    if (!button.disabled) form.requestSubmit();
  }
});
async function request(path, url) {
  if (!backend) throw Error('云端服务尚未连接');
  const options = {
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(95000),
  };
  if (url)
    Object.assign(options, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
  const r = await fetch(backend + path, options);
  if (r.status === 429) throw Error('请求频繁，请稍后重试');
  if (r.status === 404) throw Error('任务已过期');
  if (!r.ok) throw Error('服务繁忙，请稍后重试');
  return r.json();
}
async function platform(url, show) {
  let job = await request('/v3/jobs', url);
  const expires = Date.now() + 25 * 60000;
  while (!['ready', 'error'].includes(job.state)) {
    if (Date.now() > expires) throw Error('处理超时，请重试');
    show(job.message);
    await wait(1400);
    job = await request('/v3/jobs/' + job.id);
  }
  if (job.state === 'error') throw Error(job.message);
  return { href: backend + '/v3/files/' + job.id + '/' + job.ticket, name: job.name };
}
async function resolveX(url, show) {
  const [, id, part] = new URL(url).pathname.match(/status\/(\d+)(?:\/video\/(\d+))?/);
  // Only the public numeric post ID leaves the browser. Never forward the share query.
  const r = await fetch('https://api.fxtwitter.com/status/' + id, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(16000),
  });
  if (!r.ok) throw Error('X 视频暂时无法读取');
  const info = (await r.json()).tweet?.media;
  const video = part
    ? info?.all?.[Number(part) - 1] || info?.videos?.[Number(part) - 1]
    : info?.videos?.[0];
  const versions = (video?.variants || []).filter((v) => v.content_type === 'video/mp4');
  if (video?.url) versions.push({ url: video.url, bitrate: 0 });
  const pixels = (v) => {
    const match = v.url.match(/\/(\d+)x(\d+)\//);
    return match ? Number(match[1]) * Number(match[2]) : 0;
  };
  const best = versions
    .filter((v) => /^https:\/\/video\.twimg\.com\/[^?#]+\.mp4(?:\?|$)/.test(v.url))
    .sort((a, b) => pixels(b) - pixels(a) || b.bitrate - a.bitrate)[0];
  if (!best) throw Error('未找到可下载的 X 视频');
  const file = await direct(best.url, show);
  file.name = 'X-' + id + (part ? '-' + part : '') + '.mp4';
  return file;
}
async function shareLookup(url) {
  const r = await fetch('https://cxcboss-video-links.1967994768.workers.dev/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    signal: AbortSignal.timeout(45000),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  if (r.status === 429) throw Error('请求频繁，请稍后重试');
  if (!r.ok) throw Error('分享页暂时无法读取');
  return r.json();
}
async function resolveDouyin(url, show) {
  const data = await shareLookup(url);
  const expected = new URL(url).pathname.match(/\/video\/(\d+)/)?.[1];
  if (!/^\d{15,22}$/.test(data.id) || (expected && expected !== data.id) || !Array.isArray(data.urls))
    throw Error('抖音分享链接无效');
  let last;
  for (const value of data.urls.slice(0, 4)) {
    try {
      const u = new URL(value);
      if (
        u.protocol !== 'https:' ||
        u.username ||
        u.password ||
        u.port ||
        !u.hostname.endsWith('.douyinvod.com')
      )
        continue;
      const file = await direct(u.href, show);
      file.name = '抖音-' + data.id + '.mp4';
      return file;
    } catch (e) {
      last = e;
    }
  }
  throw last || Error('抖音未提供可下载视频');
}

let nextTikTok = 0;
async function resolveTikTok(url, show) {
  // Only send a canonical public URL, stripped of tracking and share text.
  if (!new URL(url).pathname.includes('/video/')) {
    const long = await shareLookup(url).catch(() => null);
    if (long?.url) {
      const item = VideoRules.classify(long.url);
      if (item.platform === 'tiktok') url = item.url;
    }
  }
  const target = new URL('https://www.tikwm.com/api/');
  target.searchParams.set('url', url);
  target.searchParams.set('hd', '1');
  const expected = new URL(url).pathname.match(/\/video\/(\d+)/)?.[1];
  const slot = Math.max(Date.now(), nextTikTok);
  nextTikTok = slot + 1300;
  if (slot > Date.now()) await wait(slot - Date.now());
  const response = await fetch(target, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(22000),
  });
  if (!response.ok) throw Error('TikTok 暂时无法读取');
  const { data, code } = await response.json();
  if (code !== 0 || !data || !/^\d{8,24}$/.test(data.id) || (expected && data.id !== expected))
    throw Error('TikTok 链接无法解析');
  if (data.images?.length) throw Error('暂不支持图集');
  const urls = new Set();
  for (const value of [data.hdplay, data.play, data.wmplay]) {
    if (!value) continue;
    let candidate;
    try {
      candidate = new URL(value, 'https://www.tikwm.com/');
    } catch {
      continue;
    }
    if (candidate.protocol !== 'https:' || candidate.username || candidate.password || candidate.port)
      continue;
    if (
      !/(^|\.)(tiktokcdn(-us|-eu)?\.com|tiktokv\.com|tiktok\.com|tikwm\.com|ibytedtos\.com|byteoversea\.com)$/.test(
        candidate.hostname,
      )
    )
      continue;
    urls.add(candidate.href);
  }
  let lastError;
  for (const candidate of urls) {
    try {
      const file = await direct(candidate, show);
      file.name = 'TikTok-' + data.id + '.mp4';
      return file;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError || Error('TikTok 没有可用视频');
}

async function processVideo(url, show) {
  const r = await fetch('https://cxcboss-video-links.1967994768.workers.dev/tracks', {
    method: 'POST',
    body: JSON.stringify({ url }),
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(600000),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  if (r.status === 429) throw Error('请求频繁，请稍后重试');
  if (!r.ok) {
    const { error } = await r.json().catch(() => ({}));
    if (error === 'youtube-login') throw Error('YouTube 要求登录验证');
    if (error === 'large') throw Error('音视频超过 240 MB');
    if (error === 'short') throw Error('短链接无法展开');
    if (error === 'track-access') throw Error('平台未允许读取文件');
    if (error?.startsWith('bili-')) throw Error('B 站暂未提供可下载的画面和声音');
    if (error?.startsWith('youtube-')) throw Error('YouTube 暂无公开下载流');
    throw Error('视频解析暂时不可用');
  }
  const { id, sizes, duration } = JSON.parse(r.headers.get('x-tracks') || '{}');
  if (
    !Array.isArray(sizes) ||
    ![1, 2].includes(sizes.length) ||
    sizes.some((x) => !Number.isSafeInteger(x) || x < 0 || (x === 0 && sizes.length !== 1)) ||
    !/^[\w-]+$/.test(id)
  )
    throw Error('分轨信息无效');
  const total = sizes.reduce((sum, n) => sum + n, 0);
  if (total > 240 * 1024 * 1024) throw Error('音视频超过 240 MB');
  const reader = r.body.getReader(),
    chunks = [];
  let seen = 0,
    percent = -1;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    seen += value.byteLength;
    if (seen > (total || 240 * 1024 * 1024)) {
      await reader.cancel();
      throw Error(total ? '文件长度不符' : '音视频超过 240 MB');
    }
    chunks.push(value);
    if (!total) {
      show('正在下载 ' + (seen / 1048576).toFixed(1) + ' MB');
      continue;
    }
    const progress = Math.floor((seen * 100) / total);
    if (progress !== percent) {
      percent = progress;
      show('正在下载 ' + progress + '%');
    }
  }
  if (!seen || (total && seen !== total)) throw Error('下载不完整');
  const raw = new Blob(chunks, { type: 'video/mp4' });
  chunks.length = 0;
  let output = raw;
  if (sizes.length === 2) {
    show('正在合并音视频…');
    const { mergeTracks } = await import('./probe.js?v=4.1');
    output = await mergeTracks(raw.slice(0, sizes[0]), raw.slice(sizes[0]), duration).catch((e) => {
      throw Error('音视频合并失败');
    });
  }
  return checkedFile(output, new URL(id + '.mp4', location.origin).href, show, duration || -1);
}

async function prepare(item, show) {
  if (!backend && ['youtube', 'bilibili'].includes(item.platform)) return processVideo(item.url, show);

  if (item.kind === 'direct') return direct(item.url, show);
  const resolve = { x: resolveX, tiktok: resolveTikTok, douyin: resolveDouyin }[item.platform];
  if (resolve) {
    try {
      return await resolve(item.url, show);
    } catch (e) {
      if (!backend) throw e;
    }
  }
  return platform(item.url, show);
}
const maxBytes = 256 * 1024 * 1024;
async function direct(url, show) {
  show('正在下载…');
  const isX = new URL(url).hostname === 'video.twimg.com';
  // Stream once. Resume interrupted X transfers at the first missing byte only.
  const chunks = [];
  let total = 0,
    size = 0,
    percent = -1;
  for (let attempt = 0; attempt < 3; attempt++) {
    const resume = total > 0 && size > 0;
    const controller = new AbortController();
    const idle = () => setTimeout(() => controller.abort(), 90000);
    let timer = idle();
    try {
      const response = await fetch(url, {
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        headers: resume ? { Range: 'bytes=' + total + '-' + (size - 1) } : {},
        signal: controller.signal,
      });
      const type = response.headers.get('content-type');
      if (!response.ok || !/^video\//i.test(type)) throw Error('无法读取视频文件');
      const length = Number(response.headers.get('content-length')) || 0;
      if (response.status === 206) {
        if (!resume || length !== size - total) throw Error('视频片段不完整');
      } else {
        size = response.headers.has('content-encoding') ? 0 : length;
        total = 0;
        chunks.length = 0;
      }
      if (size > maxBytes) throw Error('直链文件超过 256 MB');
      const reader = response.body.getReader();
      for (;;) {
        clearTimeout(timer);
        timer = idle();
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) throw Error('直链文件超过 256 MB');
        chunks.push(value);
        const current = Math.min(100, Math.floor((total * 100) / size));
        if (size > 0 && current !== percent) {
          percent = current;
          show('正在下载 ' + percent + '%');
        }
      }
      if (!total || (size > 0 && total !== size)) throw Error('下载不完整');
      return checkedFile(new Blob(chunks, { type }), url, show);
    } catch (err) {
      controller.abort();
      if (!isX || attempt === 2 || size > maxBytes || total > maxBytes) {
        if (err.name === 'AbortError') throw Error('下载超时，请重试');
        throw err;
      }
      show('网络中断，正在重试…');
      await wait(600 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }
}
async function checkedFile(blob, url, show, expected = 0) {
  show('正在检查音视频…');
  const { checkTracks } = await import('./probe.js?v=4.1');
  const tracks = await checkTracks(blob, expected).catch(() => null);
  if (!tracks?.video) throw Error('视频文件无效');
  if (!tracks.audio) throw Error('视频缺少音轨');
  const href = URL.createObjectURL(blob);
  setTimeout(() => URL.revokeObjectURL(href), 600000);
  return {
    href,
    size: tracks.width && tracks.height ? tracks.width + '×' + tracks.height : '',
    name: decodeURIComponent(new URL(url).pathname.split('/').pop()).replace(/[\\/]/g, '_'),
  };
}
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (button.disabled) return;
  const { items, errors } = VideoRules.splitLinks(input.value, location.origin);
  if (!items.length) {
    notify(errors[0] || '请粘贴有效的视频链接', true);
    input.focus();
    return;
  }
  button.disabled = true;
  const saved = [],
    failed = [];
  try {
    for (const [i, item] of items.entries()) {
      const show = (text) =>
        notify((items.length > 1 ? i + 1 + ' / ' + items.length + ' · ' : '') + text);
      show('正在解析…');
      try {
        const file = await prepare(item, show);
        const link = document.createElement('a');
        link.href = file.href;
        link.download = file.name;
        link.textContent = items.length > 1 ? '保存第 ' + (i + 1) + ' 个' : '重新保存';
        if (file.size) link.textContent += ' · ' + file.size;
        link.rel = 'noreferrer';
        statusLine.replaceChildren(link);
        link.click();
        saved.push(link);
        await wait(750);
      } catch (err) {
        failed.push(
          (items.length > 1 ? '第 ' + (i + 1) + ' 个' : '') +
            (err instanceof TypeError || err.name === 'TimeoutError' ? '连接失败，请重试' : err.message),
        );
      }
    }
    if (errors.length) failed.push(errors.length + ' 个链接未识别');
    notify(failed.join('，') || '已请求保存', failed.length > 0);
    for (const link of saved) statusLine.append(' ', link);
  } finally {
    button.disabled = false;
  }
});

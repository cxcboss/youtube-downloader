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
async function prepare(item, show) {
  if (item.kind === 'direct') return direct(item.url, show);
  if (item.platform === 'x') {
    try {
      return await resolveX(item.url, show);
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
async function checkedFile(blob, url, show) {
  show('正在检查音视频…');
  const { checkTracks } = await import('./probe.js?v=3');
  const tracks = await checkTracks(blob).catch(() => null);
  if (!tracks?.video) throw Error('视频文件无效');
  if (!tracks.audio) throw Error('视频缺少音轨');
  const href = URL.createObjectURL(blob);
  setTimeout(() => URL.revokeObjectURL(href), 600000);
  return {
    href,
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

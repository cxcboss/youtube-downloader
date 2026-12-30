(function (root) {
  'use strict';
  const hosts =
    /(?:https?:\/\/|(?:(?:www\.|m\.|mobile\.|music\.|v\.|ies\.|vm\.|vt\.)?(?:douyin\.com|iesdouyin\.com|bilibili\.com|youtube\.com|twitter\.com|x\.com|tiktok\.com)|youtu\.be|b23\.tv)\/|BV[0-9A-Za-z]{10})/gi;
  function classify(value, localOrigin = '') {
    if (typeof value !== 'string' || value.length > 4096) throw Error('链接长度无效');
    const u = new URL(value);
    if (u.username || u.password || (u.port && u.origin !== localOrigin)) throw Error('链接无效');
    const h = u.hostname,
      p = u.pathname,
      param = (key) => u.searchParams.get(key) || '';
    if (!/^https?:$/.test(u.protocol)) throw Error('链接无效');
    const item = (platform, path) => ({ kind: 'platform', platform, url: 'https://' + path });
    let m;
    if (
      ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(h)
    ) {
      const id =
        h === 'youtu.be'
          ? p.match(/^\/([\w-]{11})\/?$/)?.[1]
          : p === '/watch'
            ? param('v')
            : p.match(/^\/(?:shorts|live|embed|v)\/([\w-]{11})\/?$/)?.[1];
      if (/^[\w-]{11}$/.test(id || '')) return item('youtube', 'www.youtube.com/watch?v=' + id);
    }
    if (
      ['douyin.com', 'www.douyin.com', 'iesdouyin.com', 'www.iesdouyin.com', 'm.douyin.com'].includes(h)
    ) {
      const id =
        p.match(/^\/(?:share\/)?video\/(\d+)\/?$/)?.[1] || param('modal_id') || param('aweme_id');
      if (/^\d{1,24}$/.test(id)) return item('douyin', 'www.douyin.com/video/' + id);
    }
    if (
      ['bilibili.com', 'www.bilibili.com', 'm.bilibili.com'].includes(h) &&
      (m = p.match(/^\/video\/(BV[\da-zA-Z]{10}|av\d+)\/?$/))
    ) {
      return item(
        'bilibili',
        'www.bilibili.com/video/' + m[1] + (/^[1-9]\d{0,3}$/.test(param('p')) ? '?p=' + param('p') : ''),
      );
    }
    if (
      /^(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com$/.test(h) &&
      (m = p.match(/^\/(?:i\/web|\w+)\/status(?:es)?\/(\d+)(\/video\/[1-9]\d?)?\/?$/))
    ) {
      return item('x', 'x.com/i/status/' + m[1] + (m[2] || ''));
    }
    if (/^(?:(?:www|m)\.)?tiktok\.com$/.test(h)) {
      if (/^\/@[\w.-]+\/video\/\d+\/?$/.test(p))
        return item('tiktok', 'www.tiktok.com' + p.replace(/\/$/, ''));
      if (/^\/t\/[\w-]+\/?$/.test(p)) return item('tiktok', 'www.tiktok.com' + p);
      if ((m = p.match(/^\/(?:v|share\/video|embed\/v2|player\/v1)\/(\d{8,24})(?:\.html)?\/?$/)))
        return item('tiktok', 'www.tiktok.com/@_/video/' + m[1]);
    }
    const short = {
      'b23.tv': 'bilibili',
      'v.douyin.com': 'douyin',
      'vm.tiktok.com': 'tiktok',
      'vt.tiktok.com': 'tiktok',
    }[h];
    if (typeof short === 'string' && /^\/[\w-]{1,100}\/?$/.test(p)) return item(short, h + p);

    const local =
      localOrigin === u.origin && /^http:\/\/(?:localhost|127\.0\.0\.1)(:\d+)?$/.test(localOrigin);
    if (
      !local &&
      (u.protocol !== 'https:' ||
        !h.includes('.') ||
        h.includes(':') ||
        /^[0-9.]+$/.test(h) ||
        /\.(?:local|internal|localhost|test|home|lan|invalid)\.?$/.test(h))
    )
      throw Error('链接无效');
    if (!/\.(?:mp4|mov|webm|mkv|m4v|ogv)$/i.test(p)) throw Error('未识别视频链接');
    u.hash = '';
    return { kind: 'direct', platform: 'direct', url: u.href };
  }

  function splitLinks(text, localOrigin = '') {
    const items = [],
      errors = [],
      seen = new Set();
    let duplicates = 0;
    if (text.length > 100000) return { items, errors: ['内容过长'], duplicates };
    text = text.replace(/\\([:._/])/g, '$1').replace(/\[[^\]\n]*\]\((https?:\/\/[^\s)]+)\)/gi, ' $1 ');
    const parts = [];
    for (const hit of text.matchAll(hosts)) {
      const pos = hit.index,
        prev = text[pos - 1] || '';
      const full = /^http/i.test(hit[0]);
      const last = parts.at(-1);
      // The protocol is a delimiter even when the previous URL has no trailing slash.
      if (last && pos === last.start + last.prefix && last.prefix) continue;
      if (!full && /[\w./@=:%-]/.test(prev)) {
        if (!last || /[\s\u3000-\u9fff]/u.test(text.slice(last.start, pos))) continue;
        try {
          const left = text.slice(last.start, pos);
          const first = classify(
            /^BV[0-9A-Za-z]{10}$/.test(left)
              ? 'https://www.bilibili.com/video/' + left
              : /^http/i.test(left)
                ? left
                : 'https://' + left,
          );
          if (first.kind !== 'platform' || left.includes('?')) continue;
        } catch {
          continue;
        }
      }
      parts.push({ start: pos, prefix: full ? hit[0].length : 0 });
    }
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const raw = text
        .slice(part.start, parts[i + 1]?.start)
        .split(/[\s<>"'\[\]{}()\u2000-\u9fff\uff00-\uffef]/u, 1)[0]
        .replace(/[),.;!?]+$/, '');
      try {
        const url = /^BV[a-zA-Z0-9]{10}$/.test(raw)
          ? 'https://www.bilibili.com/video/' + raw
          : part.prefix
            ? raw
            : 'https://' + raw;
        const parsed = classify(url, localOrigin);
        if (seen.has(parsed.url)) {
          duplicates++;
          continue;
        }
        seen.add(parsed.url);
        items.push(parsed);
      } catch {
        errors.push('未识别视频链接');
      }
    }
    return { items, errors, duplicates };
  }
  const api = { classify, splitLinks };
  if (typeof module === 'object') module.exports = api;
  else root.VideoRules = api;
})(globalThis);

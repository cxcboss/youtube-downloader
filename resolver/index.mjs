import { packageTracks } from './streams.mjs';
const origin = 'https://cxcboss.github.io';
const headers = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
  Vary: 'Origin',
};
const reply = (body, status = 200) => Response.json(body, { headers, status });
const mobile =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const valid = (u, domain) =>
  u.protocol === 'https:' &&
  !u.username &&
  !u.password &&
  !u.port &&
  (u.hostname === domain || u.hostname.endsWith('.' + domain));
async function redirected(url) {
  const res = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(9000),
    headers: { 'User-Agent': mobile, Range: 'bytes=0-7' },
  });
  await res.body?.cancel();
  const location = res.headers.get('Location');
  if (!location || res.status < 300 || res.status > 399) throw Error('redirect');
  return new URL(location, url);
}
async function douyin(id, env) {
  const selector = 'video[src],video source[src]';
  const response = await env.BROWSER.quickAction('scrape', {
    url: 'https://www.iesdouyin.com/share/video/' + id + '/',
    elements: [{ selector }],
    userAgent: mobile,
    rejectResourceTypes: ['image', 'media', 'font'],
    gotoOptions: { waitUntil: 'domcontentloaded', timeout: 15000 },
    waitForSelector: { selector, timeout: 9000 },
  });
  if (!response.ok) return reply({ error: 'browser', status: response.status }, 502);
  const result = await response.json();
  const group = (result.result || result)[0];
  const urls = [];
  for (const row of group?.results?.slice(0, 4) || []) {
    const src = row.attributes?.find((a) => a.name === 'src')?.value;
    if (!src) continue;
    let u;
    try {
      u = new URL(src, 'https://www.iesdouyin.com');
      if (
        (valid(u, 'iesdouyin.com') || valid(u, 'douyin.com')) &&
        /^\/aweme\/v1\/play(?:wm)?\//.test(u.pathname)
      )
        u = await redirected(u);
      if (valid(u, 'douyinvod.com')) urls.push(u.href);
    } catch {}
  }
  if (!urls.length) return reply({ error: 'unavailable' }, 422);
  return reply({ id, urls: [...new Set(urls)] });
}
export default {
  async fetch(req, env) {
    if (
      req.headers.get('Origin') !== origin ||
      !['/resolve', '/tracks'].includes(new URL(req.url).pathname)
    )
      return reply({}, 403);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (
      req.method !== 'POST' ||
      req.headers.get('content-type') !== 'application/json' ||
      Number(req.headers.get('content-length')) > 1024
    )
      return reply({}, 400);
    if (!(await env.RATE.limit({ key: req.headers.get('cf-connecting-ip') || 'default' })).success)
      return reply({}, 429);
    try {
      const { url, mode } = await req.json();
      if (typeof url !== 'string' || url.length > 260) return reply({}, 400);
      let u = new URL(url);
      if (new URL(req.url).pathname === '/tracks') {
        if (u.protocol !== 'https:' || u.username || u.password || u.port) return reply({}, 400);
        try {
          return await packageTracks(u, mode, headers);
        } catch (e) {
          const code =
            /^(?:bili-(?:page|tracks)|youtube-page|youtube-login|youtube-unavailable|youtube-tracks|invalid|short|large|track-access)$/.test(
              e.message,
            )
              ? e.message
              : 'unavailable';
          return reply({ error: code }, 422);
        }
      }
      if (
        valid(u, 'tiktok.com') &&
        ['vm.tiktok.com', 'vt.tiktok.com', 'www.tiktok.com'].includes(u.hostname) &&
        /^\/(?:t\/)?[\w-]{1,90}\/?$/.test(u.pathname)
      ) {
        const dest = await redirected(u.origin + u.pathname);
        if (valid(dest, 'tiktok.com') && /^\/@[\w.-]+\/video\/\d+\/?$/.test(dest.pathname))
          return reply({ url: 'https://www.tiktok.com' + dest.pathname });
        return reply({}, 422);
      }
      if (
        valid(u, 'douyin.com') &&
        u.hostname === 'v.douyin.com' &&
        /^\/[\w-]{1,90}\/?$/.test(u.pathname)
      )
        u = await redirected(u.origin + u.pathname);
      if (!valid(u, 'douyin.com') && !valid(u, 'iesdouyin.com')) return reply({}, 400);
      const id = u.pathname.match(/^\/(?:share\/)?video\/(\d{15,22})\/?$/)?.[1];
      if (!id) return reply({}, 400);
      return await douyin(id, env);
    } catch (e) {
      return reply({ error: e.message === 'redirect' ? 'redirect' : 'unavailable' }, 502);
    }
  },
};

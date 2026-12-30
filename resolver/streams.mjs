// Resolve one public video per request. Never accept a client-provided media host,
// credentials or arbitrary request headers. No public file URL or CDN cache.
const desktop =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const maxSize = 240 * 1024 * 1024;
function failure(reason) {
  throw new Error(reason);
}
async function get(url, referer, timeout = 14000) {
  const headers = { 'User-Agent': desktop, 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' };
  if (referer) headers.Referer = referer;
  return fetch(url, {
    headers,
    redirect: 'manual',
    cache: 'no-store',
    signal: AbortSignal.timeout(timeout),
  });
}
function embedded(html, key) {
  const m = html.match(key);
  if (!m) return null;
  const start = m.index + m[0].length;
  const close = html.indexOf('</script>', start);
  if (close < 0) return null;
  const script = html.slice(start, close);
  const end = script.lastIndexOf('}');
  if (end < 0) return null;
  try {
    return JSON.parse(script.slice(0, end + 1));
  } catch {}
  // Some pages append a second assignment to the same script block.
  let attempts = 0;
  for (const stop of script.matchAll(/}\s*;/g)) {
    if (++attempts > 4) break;
    try {
      return JSON.parse(script.slice(0, stop.index + 1));
    } catch {}
  }
  return null;
}
function link(raw, platform) {
  try {
    const u = new URL(raw);
    const allowed =
      platform === 'bilibili' ? /^[\w.-]+\.bilivideo\.(?:com|cn)$/ : /^[\w.-]+\.googlevideo\.com$/;
    if (!allowed.test(u.hostname) || u.port || u.username || u.password || !/^https?:$/.test(u.protocol))
      return null;
    u.protocol = 'https:';
    return u.href;
  } catch {
    return null;
  }
}
const area = (f) => (f.width || 0) * (f.height || 0);
const rate = (f) =>
  Number(String(f.frameRate || f.frame_rate || f.fps || 0).split('/')[0]) /
  Number(String(f.frameRate || f.frame_rate || '').split('/')[1] || 1);
const bitrate = (f) => Number(f.bandwidth || f.bitrate || 0);
export function rank(a, b) {
  return (
    area(b) - area(a) ||
    rate(b) - rate(a) ||
    Number(/avc1/.test(b.codecs || b.mimeType)) - Number(/avc1/.test(a.codecs || a.mimeType)) ||
    bitrate(b) - bitrate(a)
  );
}
export function picks(tracks, platform) {
  return tracks
    .filter((t) => !t.drmFamilies && !t.drmTrackType && !t.drm)
    .map((t) => {
      const urls = [t.baseUrl || t.base_url || t.url, ...(t.backupUrl || t.backup_url || [])]
        .map((url) => link(url, platform))
        .filter(Boolean);
      return { ...t, urls };
    })
    .filter((t) => t.urls.length)
    .sort(rank);
}
async function publicBili(code, part) {
  if (part !== '1' || !code.startsWith('BV')) return;
  const api =
    'https://api.xingzhige.com/API/b_parse/?url=' +
    encodeURIComponent('https://www.bilibili.com/video/' + code + '/');
  const r = await get(api, undefined, 10000);
  if (!r.ok) return;
  const { data } = await r.json();
  if (data?.bvid !== code || !/^\d+$/.test(data?.cid)) return;
  const src = link(data.video?.url, 'bilibili');
  if (
    !src ||
    !new URL(src).pathname.includes('/' + data.cid + '/') ||
    !new URL(src).pathname.endsWith('.mp4')
  )
    return;
  return { bvid: code, cid: data.cid, combined: [{ urls: [src] }] };
}
async function bili(u) {
  if (u.hostname === 'b23.tv' && /^\/[\w-]{1,90}\/?$/.test(u.pathname)) {
    const r = await get(u.origin + u.pathname);
    await r.body?.cancel();
    if (!r.headers.has('Location')) failure('short');
    u = new URL(r.headers.get('Location'), u);
  }
  if (!['www.bilibili.com', 'm.bilibili.com', 'bilibili.com'].includes(u.hostname)) failure('invalid');
  const code = u.pathname.match(/^\/video\/(BV[\da-zA-Z]{10}|av\d{1,18})\/?$/)?.[1];
  const part = u.searchParams.get('p') || '1';
  if (!code || !/^[1-9]\d{0,3}$/.test(part)) failure('invalid');
  const ref = 'https://www.bilibili.com/video/' + code + '/' + (part === '1' ? '' : '?p=' + part);
  const page = await get(ref).catch(() => null);
  const html = page ? await page.text() : '';

  let info = embedded(html, /window\.__INITIAL_STATE__\s*=\s*/)?.videoData;
  if (!info?.bvid) {
    const key = code.startsWith('BV') ? 'bvid=' + code : 'aid=' + code.slice(2);
    for (const kind of ['player/pagelist', 'web-interface/wbi/view', 'web-interface/view']) {
      const api = 'https://api.bilibili.com/x/' + kind + '?' + key;
      const meta = await get(api, ref).catch(() => null);
      if (!meta) continue;
      const j = await meta.json().catch(() => null);

      if (meta.status === 412) break;
      if (j?.code !== 0) continue;
      info = Array.isArray(j.data) ? { pages: j.data, bvid: code } : j.data;
      if (info?.bvid?.startsWith('BV')) break;
    }
    if (!info?.bvid) {
      info = await publicBili(code, part).catch(() => null);
    }
  }
  const cid = info?.pages?.[Number(part) - 1]?.cid || (part === '1' && info?.cid);
  if (
    !cid ||
    !info.bvid ||
    (code.startsWith('BV') && info.bvid !== code) ||
    !/^BV[\da-zA-Z]{10}$/.test(info.bvid) ||
    !/^\d+$/.test(cid)
  )
    failure('bili-page');
  const listed = embedded(html, /window\.__playinfo__\s*=\s*/)?.data;
  const variants = [];
  if (listed?.dash?.video && part === '1') variants.push(listed);
  const qs = new URLSearchParams({
    bvid: info.bvid,
    cid,
    qn: 127,
    fnval: 4048,
    fnver: 0,
    fourk: 1,
    try_look: 1,
  });
  for (const kind of ['playurl', 'wbi/playurl']) {
    const res = await get('https://api.bilibili.com/x/player/' + kind + '?' + qs, ref).catch(() => null);
    if (!res) continue;
    const j = await res.json().catch(() => null);

    if (res.status === 412) break;
    if (!j || j.code !== 0 || !j.data?.dash || j.data.is_preview) continue;
    variants.push(j.data);
    if ((j.data.dash.video || []).some((f) => f.id >= 80)) break;
  }
  if (variants.length && variants.every((v) => v.is_preview || v.has_paid)) failure('bili-tracks');
  const tracks = variants
    .filter(
      (v) =>
        !v.is_preview &&
        !v.has_paid &&
        (!info.pages?.[part - 1]?.duration ||
          v.timelength >= 1000 * info.pages[part - 1].duration - 1800),
    )
    .map((v) => v.dash);
  const video = picks(
    tracks.flatMap((d) => d.video || []).filter((t) => /^(avc1|hev1|hvc1|av01)/.test(t.codecs)),
    'bilibili',
  );
  const audio = picks(
    tracks.flatMap((d) => d.audio || []).filter((t) => /^mp4a/.test(t.codecs)),
    'bilibili',
  );
  if (!video.length || !audio.length) {
    if (variants.length && !tracks.length) failure('bili-tracks');
    const fallback = info.combined ? info : await publicBili(code, part).catch(() => null);
    if (fallback?.combined && fallback.cid == cid)
      return {
        id: code,
        ref,
        video: fallback.combined,
        audio: [],
        duration: Number(info.pages?.[0]?.duration) || 0,
      };
  }
  if (!video.length || !audio.length) failure('bili-tracks');
  return {
    id: code + (part === '1' ? '' : '-P' + part),
    ref,
    video,
    audio,
    combined: info.combined,
    duration: Number(tracks[0]?.duration) || 0,
  };
}
async function youtube(u) {
  const id = u.searchParams.get('v');
  if (u.hostname !== 'www.youtube.com' || u.pathname !== '/watch' || !/^[\w-]{11}$/.test(id || ''))
    failure('invalid');
  const ref = 'https://www.youtube.com/watch?v=' + id;
  try {
    return await watchPage(id, ref);
  } catch (err) {
    if (!['youtube-page', 'youtube-tracks'].includes(err.message)) throw err;
    // A fallback may supply several complete MP4s or one short-lived stream.
    const response = await get(
      'https://freeapi.pro/api/alldl?url=' + encodeURIComponent('https://youtu.be/' + id),
      undefined,
      48000,
    );
    const data = await response.json().catch(() => null);
    const info = data?.mediaInfo;
    if (!response.ok || data?.success !== true || info?.platform !== 'YouTube') throw err;
    const verifiedThumb = ['hqdefault', 'mqdefault', 'sddefault', 'default', 'maxresdefault'].some(
      (name) => info.thumbnail === 'https://i.ytimg.com/vi/' + id + '/' + name + '.jpg',
    );
    const options = [...(Array.isArray(info.qualities) ? info.qualities : []), { url: info.videoUrl }];
    const video = [];
    for (const option of options) {
      try {
        const src = new URL(option.url);
        if (src.origin !== 'https://yt-down.net' || src.username || src.password) continue;
        const path = decodeURIComponent(src.pathname);
        const m = path.match(/^\/api\/sc\/([A-Za-z0-9_-]{11}):mp4:(\d{2,4})$/);
        const stream = verifiedThumb && /^\/api\/stream\/worky-\d{1,3}\/[a-f0-9]{32}$/.test(path);
        if (!stream && m?.[1] !== id) continue;
        video.push({
          urls: [src.href],
          quality: Number(m?.[2] || parseInt(option.quality, 10) || 0),
          allowChunked: true,
        });
      } catch {}
    }
    if (!video.length) throw err;
    video.sort((a, b) => b.quality - a.quality);
    return { id, video, audio: [], duration: err.duration || 0 };
  }
}
async function watchPage(id, ref) {
  const page = await get(ref);
  let player = page.ok ? embedded(await page.text(), /(?:var )?ytInitialPlayerResponse\s*=\s*/) : null;
  if (!player) {
    const embed = await get('https://www.youtube.com/embed/' + id, ref);
    const cfg = embed.ok ? embedded(await embed.text(), /ytplayer\.config\s*=\s*/) : null;
    player = cfg?.args?.raw_player_response || null;
    if (!player) failure('youtube-page');
  }
  const status = player?.playabilityStatus?.status;
  if (status === 'LOGIN_REQUIRED') failure('youtube-login');
  if (status !== 'OK' || player?.videoDetails?.videoId !== id || player.videoDetails.isLiveContent)
    failure('youtube-unavailable');
  const data = player.streamingData;
  const adaptive = picks(data?.adaptiveFormats || [], 'youtube');
  const video = adaptive.filter((t) => t.mimeType?.startsWith('video/mp4'));
  const audio = adaptive.filter((t) => t.mimeType?.startsWith('audio/mp4'));
  const combined = picks(data?.formats || [], 'youtube').filter(
    (t) => t.mimeType?.startsWith('video/mp4') && t.audioQuality,
  );
  if (!video.length || !audio.length || area(combined[0] || {}) > area(video[0])) {
    if (!combined.length)
      throw Object.assign(new Error('youtube-tracks'), {
        duration: Number(player.videoDetails.lengthSeconds) || 0,
      });
    return { id, ref, video: combined, audio: [], duration: Number(player.videoDetails.lengthSeconds) };
  }
  return { id, ref, video, audio, combined, duration: Number(player.videoDetails.lengthSeconds) };
}
async function openTrack(candidates, ref) {
  const seen = new Set();
  for (const format of candidates) {
    for (const src of format.urls) {
      if (seen.size >= 5) failure('track-access');
      if (seen.has(src)) continue;
      seen.add(src);
      const res = await get(src, ref, 600000).catch(() => null);
      const bytes = Number(res?.headers.get('content-length'));
      if (
        res?.status === 200 &&
        /^(?:audio|video)\/|^application\/octet-stream/i.test(res.headers.get('content-type') || '') &&
        (bytes > 0 || (format.allowChunked && res.body && !res.headers.has('content-length')))
      ) {
        if (bytes > maxSize) {
          await res.body.cancel();
          failure('large');
        }
        return { stream: res.body, bytes, format };
      }
      await res?.body?.cancel();
    }
  }
  failure('track-access');
}
export async function packageTracks(u, mode, headers) {
  const spec = u.hostname === 'www.youtube.com' ? await youtube(u) : await bili(u);
  const { id, ref, video, audio, duration } = spec;
  if (mode === 'info')
    return Response.json(
      {
        id,
        duration,
        width: video[0].width,
        height: video[0].height,
        channels: audio.length ? 'split' : 'combined',
      },
      { headers },
    );
  const tracks = [];
  try {
    try {
      tracks.push(await openTrack(video, ref));
      if (audio.length) tracks.push(await openTrack(audio, ref));
    } catch (e) {
      if (!spec.combined?.length || !e.message.startsWith('track-access')) throw e;
      await Promise.allSettled(tracks.splice(0).map((t) => t.stream.cancel()));
      tracks.push(await openTrack(spec.combined, ref));
    }
    const length = tracks.reduce((n, t) => n + t.bytes, 0);
    if (length > maxSize) failure('large');
    const desc = {
      id,
      duration,
      width: tracks[0].format.width,
      height: tracks[0].format.height,
      sizes: tracks.map((t) => t.bytes),
    };
    const responseHeaders = {
      ...headers,
      'Content-Type': 'application/octet-stream',
      'X-Tracks': JSON.stringify(desc),
      'Access-Control-Expose-Headers': 'X-Tracks',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store, no-transform',
    };
    if (tracks.length === 1 && length > 0)
      return new Response(tracks[0].stream, { headers: responseHeaders });
    let transferred = 0,
      cursor = 0,
      reader;
    const body = new ReadableStream({
      async pull(controller) {
        try {
          if (!reader) reader = tracks[cursor].stream.getReader();
          const { done, value } = await reader.read();
          if (!done) {
            transferred += value.byteLength;
            if (transferred > maxSize) failure('large');
            controller.enqueue(value);
            return;
          }
          reader.releaseLock();
          reader = null;
          if (++cursor === tracks.length) controller.close();
          else return this.pull(controller);
        } catch (e) {
          controller.error(e);
          await this.cancel();
        }
      },
      async cancel() {
        await reader?.cancel().catch(() => {});
        await Promise.allSettled(tracks.slice(cursor).map((t) => t.stream.cancel()));
      },
    });
    return new Response(body, { headers: responseHeaders });
  } catch (e) {
    await Promise.allSettled(tracks.map((t) => t.stream.cancel()));
    throw e;
  }
}

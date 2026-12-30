const { test } = require('node:test');
const assert = require('node:assert/strict');
const bvid = 'BV1234567890';
const yt = 'abcdefghijk';
async function run(t, url, fetch) {
  t.mock.method(globalThis, 'fetch', fetch);
  const worker = (await import('../resolver/index.mjs')).default;
  return worker.fetch(
    new Request('https://worker.example/tracks', {
      method: 'POST',
      headers: { Origin: 'https://cxcboss.github.io', 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    }),
    { RATE: { limit: async () => ({ success: true }) } },
  );
}
const binary = (bytes) =>
  new Response(new Uint8Array(bytes), {
    headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(bytes.length) },
  });
test('Bili selects the requested part and highest resolution, sends separate tracks in order', async (t) => {
  const media = 'https://cdn.bilivideo.com/';
  const r = await run(t, 'https://www.bilibili.com/video/' + bvid + '?p=2', async (u) => {
    if (u.startsWith('https://www.bilibili.com/'))
      return new Response(
        '<script>window.__INITIAL_STATE__=' +
          JSON.stringify({ videoData: { bvid, pages: [{ cid: 33 }, { cid: 44 }] } }) +
          ';</script>',
      );
    if (u.startsWith('https://api.bilibili.com/')) {
      assert.equal(new URL(u).searchParams.get('cid'), '44');
      return Response.json({
        code: 0,
        data: {
          dash: {
            duration: 7,
            video: [
              { id: 32, width: 640, height: 360, codecs: 'avc1', baseUrl: media + 'low' },
              { id: 80, width: 1920, height: 1080, codecs: 'avc1', baseUrl: media + 'high' },
              {
                id: 120,
                width: 3840,
                height: 2160,
                codecs: 'avc1',
                baseUrl: 'https://cdn.bilivideo.com.invalid/file',
              },
            ],
            audio: [{ codecs: 'mp4a.40.2', baseUrl: media + 'aac' }],
          },
        },
      });
    }
    if (u === media + 'high') return binary([1, 2, 3]);
    if (u === media + 'aac') return binary([4, 5]);
    throw Error('invalid host');
  });
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.headers.get('X-Tracks')), {
    id: bvid + '-P2',
    width: 1920,
    height: 1080,
    duration: 7,
    sizes: [3, 2],
  });
  assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [1, 2, 3, 4, 5]);
});
test('reject a mismatched Bili fallback and never fetch a foreign file', async (t) => {
  const r = await run(t, 'https://www.bilibili.com/video/' + bvid, async (u) => {
    if (u.startsWith('https://api.xingzhige.com/'))
      return Response.json({
        data: { bvid: 'BV0000000000', cid: 42, video: { url: 'https://cdn.bilivideo.com/42/a.mp4' } },
      });
    return new Response('', { status: 412 });
  });
  assert.equal(r.status, 422);
  assert.equal((await r.json()).error, 'bili-page');
});
for (const state of ['LOGIN_REQUIRED', 'no-public-files', 'combined']) {
  test('YouTube public playback ' + state, async (t) => {
    const r = await run(t, 'https://www.youtube.com/watch?v=' + yt, async (u) => {
      if (u === 'https://media.googlevideo.com/clip') return binary([6, 7]);
      const player = {
        playabilityStatus: { status: state === 'LOGIN_REQUIRED' ? state : 'OK' },
        videoDetails: { videoId: yt, lengthSeconds: '5' },
        streamingData: {
          formats: [
            {
              mimeType: 'video/mp4',
              audioQuality: 'high',
              url: state === 'combined' ? 'https://media.googlevideo.com/clip' : undefined,
            },
          ],
        },
      };
      return new Response(
        '<script>var ytInitialPlayerResponse = ' + JSON.stringify(player) + ';</script>',
      );
    });
    if (state === 'combined') {
      assert.equal(r.status, 200);
      assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [6, 7]);
    } else {
      assert.equal(r.status, 422);
      assert.equal(
        (await r.json()).error,
        state === 'LOGIN_REQUIRED' ? 'youtube-login' : 'youtube-tracks',
      );
    }
  });
}
for (const trusted of [true, false]) {
  test('YouTube chunked fallback checks video ID and media host ' + trusted, async (t) => {
    const r = await run(t, 'https://www.youtube.com/watch?v=' + yt, async (u) => {
      if (u.startsWith('https://www.youtube.com/')) return new Response('');
      if (u.startsWith('https://freeapi.pro/'))
        return Response.json({
          success: true,
          mediaInfo: {
            platform: 'YouTube',
            thumbnail: 'https://i.ytimg.com/vi/' + (trusted ? yt : 'other') + '/hqdefault.jpg',
            videoUrl: 'https://yt-down.net/api/stream/worky-5/' + 'e'.repeat(32),
            qualities: [{ url: 'https://evil.example/api/sc/' + yt + ':mp4:1080' }],
          },
        });
      assert.equal(new URL(u).hostname, 'yt-down.net');
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'video/mp4' } });
    });
    assert.equal(r.status, trusted ? 200 : 422);
    if (trusted) {
      assert.deepEqual(JSON.parse(r.headers.get('x-tracks')).sizes, [0]);
      assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [1, 2, 3]);
    }
  });
}

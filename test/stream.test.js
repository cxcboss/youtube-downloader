const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const allowRange of [true, false]) {
  test('interrupted browser download, range support ' + allowRange, async () => {
    const el = { querySelector: () => el, addEventListener() {} };
    const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
    const sandbox = {
      document: { querySelector: () => el },
      location: { hostname: 'cxcboss.github.io' },
      URL,
      Blob,
      AbortController,
      setTimeout: (f, t) => setTimeout(f, t < 5000 ? 0 : t),
      clearTimeout,
    };
    let requests = 0;
    sandbox.fetch = async (url, options) => {
      requests++;
      if (requests === 1) {
        let start = true;
        return new Response(
          new ReadableStream({
            pull(c) {
              if (start) {
                c.enqueue(new Uint8Array([1, 2, 3]));
                start = false;
              } else c.error(new Error('connection lost'));
            },
          }),
          { headers: { 'Content-Type': 'video/mp4', 'Content-Length': '6' } },
        );
      }
      assert.equal(options.headers.Range, 'bytes=3-5');
      const data = allowRange ? [4, 5, 6] : [1, 2, 3, 4, 5, 6];
      return new Response(new Uint8Array(data), {
        status: allowRange ? 206 : 200,
        headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(data.length) },
      });
    };
    vm.runInNewContext(source + '\n checkedFile = async blob=>blob;', sandbox);
    const file = await sandbox.direct('https://video.twimg.com/fixture.mp4', () => {});
    assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [1, 2, 3, 4, 5, 6]);
    assert.equal(requests, 2);
  });
}
test('TikTok rejects mismatched videos and external hosts, falls back after unavailable HD', async () => {
  const el = { querySelector: () => el, addEventListener() {} };
  const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const data = {
    id: '123456789',
    hdplay: 'https://evil.example/foo.mp4',
    play: 'https://media.tiktokcdn.com/one.mp4',
    wmplay: 'https://media.tiktokcdn.com/two.mp4',
  };
  const attempts = [];
  const sandbox = {
    document: { querySelector: () => el },
    location: { hostname: 'cxcboss.github.io' },
    URL,
    AbortSignal,
    setTimeout,
    clearTimeout,
    fetch: async () => Response.json({ code: 0, data }),
    load: async (url) => {
      attempts.push(url);
      if (url.endsWith('one.mp4')) throw Error('unavailable');
      return { href: url };
    },
  };
  vm.runInNewContext(source + '\ndirect=load;', sandbox);
  const file = await sandbox.resolveTikTok('https://www.tiktok.com/@example/video/123456789', () => {});
  assert.equal(file.name, 'TikTok-123456789.mp4');
  assert.deepEqual(attempts, [
    'https://media.tiktokcdn.com/one.mp4',
    'https://media.tiktokcdn.com/two.mp4',
  ]);
  await assert.rejects(
    sandbox.resolveTikTok('https://www.tiktok.com/@example/video/987654321', () => {}),
  );
});
test('Douyin public share resolver only accepts specific video URLs, validates id and CDN', async () => {
  const worker = (await import('../resolver/index.mjs')).default;
  const post = (url, origin = 'https://cxcboss.github.io') =>
    worker.fetch(
      new Request('https://worker.example/resolve', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      }),
      {
        RATE: { limit: async () => ({ success: true }) },
        BROWSER: {
          quickAction: async () =>
            Response.json({
              result: [
                {
                  results: [
                    { attributes: [{ name: 'src', value: 'https://example.org/bad.mp4' }] },
                    { attributes: [{ name: 'src', value: 'https://v1.douyinvod.com/clip.mp4' }] },
                  ],
                },
              ],
            }),
        },
      },
    );
  assert.equal((await post('https://evil.com/video/1234567890123456')).status, 400);
  assert.equal(
    (await post('https://www.douyin.com/video/1234567890123456', 'https://evil.example')).status,
    403,
  );
  const ok = await (await post('https://www.douyin.com/video/1234567890123456')).json();
  assert.deepEqual(ok, { id: '1234567890123456', urls: ['https://v1.douyinvod.com/clip.mp4'] });
});

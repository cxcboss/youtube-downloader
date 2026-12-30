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

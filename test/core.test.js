const test = require('node:test'),
  assert = require('node:assert/strict');
const { classify, splitLinks } = require('../public/core.js');
test('recognizes five platforms and short/long forms without trackers', () => {
  const examples = [
    ['https://v.douyin.com/MD47gieBKx4/', 'douyin'],
    ['https://www.douyin.com/video/7723241825796645609?share=1', 'douyin'],
    ['https://x.com/test/status/1234567?s=19', 'x'],
    ['https://twitter.com/test/status/1234567', 'x'],
    ['https://vm.tiktok.com/ABCdef/', 'tiktok'],
    ['https://www.tiktok.com/@example/video/12345678', 'tiktok'],
    ['https://youtu.be/dQw4w9WgXcQ?t=20', 'youtube'],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=xyz', 'youtube'],
    ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'youtube'],
    ['https://b23.tv/Test123', 'bilibili'],
    ['https://www.bilibili.com/video/BV1abc012345?p=2&foo=bar', 'bilibili'],
  ];
  for (const [url, p] of examples) assert.equal(classify(url).platform, p, url);
  assert.equal(classify(examples[6][0]).url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(classify(examples[10][0]).url, 'https://www.bilibili.com/video/BV1abc012345?p=2');
});
test('share text, canonical deduplication, invalid URL and long batches', () => {
  const out = splitLinks(
    '复制打开抖音 https://v.douyin.com/Abc123/ ： 5pm\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ。https://youtu.be/dQw4w9WgXcQ\nhttps://unknown.example/page',
  );
  assert.equal(out.items.length, 2);
  assert.equal(out.duplicates, 1);
  assert.equal(out.errors.length, 1);
  const many = splitLinks(
    Array.from({ length: 12 }, (_, i) => 'https://v.douyin.com/Abc' + i).join('\n'),
  );
  assert.equal(many.items.length, 12);
  assert.equal(many.errors.length, 0);
});
test('blocks private, non-video, arbitrary path, credentials and unsafe scheme', () => {
  for (const url of [
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://localhost/video.mp4',
    'https://127.0.0.1/video.mp4',
    'https://192.168.1.22/video.mp4',
    'https://[::1]/video.mp4',
    'https://router.local/video.mp4',
    'https://www.youtube.com@evil.example/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/redirect?q=http://localhost',
    'https://www.youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
    'https://example.com/test.m3u8',
    'https://example.com/test.mp3',
    'https://example.com/file.mp4/../../',
    'https://evil.example:8443/file.mp4',
    'https://u:p@evil.example/file.mp4',
    'http://example.com/file.mp4',
  ])
    assert.throws(() => classify(url), url);
  assert.equal(
    classify('https://cdn.example.org/media/clip.mp4?sig=abc').url,
    'https://cdn.example.org/media/clip.mp4?sig=abc',
  );
  assert.equal(classify('http://127.0.0.1:3001/sample.mp4', 'http://127.0.0.1:3001').kind, 'direct');
});
test('preserves original schemeless and HTTP YouTube input without matching embedded hostile links', () => {
  const r = splitLinks(`youtu.be/dQw4w9WgXcQ
http://youtube.com/watch?v=dQw4w9WgXcQ
抖音 v.douyin.com/Example/`);
  assert.equal(r.items.length, 2);
  assert.equal(r.duplicates, 1);
  assert.equal(r.items[0].url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  const bad = splitLinks(
    'https://evil.example/?q=youtube.com/watch?v=dQw4w9WgXcQ evil.example/youtu.be/dQw4w9WgXcQ',
  );
  assert.equal(bad.items.length, 0);
});
test('concatenated links with mixed share text and canonical deduplication', () => {
  const r = splitLinks(
    '复制打开抖音 https://v.douyin.com/Abcd-/https://b23.tv/Ab_1https://x.com/elon/status/234?s=12https://youtu.be/abcdefghijk?si=ahttps://www.bilibili.com/video/BV1abc012345/?p=3https://youtube.com/shorts/abcdefghijk',
  );
  assert.deepEqual(
    r.items.map((i) => i.platform),
    ['douyin', 'bilibili', 'x', 'youtube', 'bilibili'],
  );
  assert.match(r.items.at(-1).url, /p=3$/);
  assert.equal(r.duplicates, 1);
  assert.deepEqual(r.errors, []);
});
test('escaped punctuation, Markdown links, BV and repeated shares', () => {
  const links = splitLinks(
    String.raw`9.87 复制打开抖音 https\://v.douyin.com/abcdef/ 直达 [https://x.com/\_name/status/123](https://x.com/_name/status/123) BV1abc012345BV1abc012346`,
  );
  assert.deepEqual(
    links.items.map((x) => x.platform),
    ['douyin', 'x', 'bilibili', 'bilibili'],
  );
  assert.equal(links.duplicates, 0);
  assert.deepEqual(links.errors, []);
});
test('share links with escaped domains and misleading Markdown captions use the destination', () => {
  const text = String.raw`[https://old.example.org/](https://youtube.com/shorts/abcdefghijk?si=123)【标题】 https\://www\.bilibili.com/video/BV1abc012345/?share_source=abc&vd_source=secret`;
  const batch = splitLinks(text);
  assert.deepEqual(
    batch.items.map((i) => i.platform),
    ['youtube', 'bilibili'],
  );
  assert.ok(!batch.items[1].url.includes('secret'));
  assert.deepEqual(batch.errors, []);
});
test('TikTok long links, mobile clips, embed IDs and short links beside Douyin', () => {
  const group = splitLinks(
    '抖音 https://v.douyin.com/abc1/https://vm.tiktok.com/AbC/https://vt.tiktok.com/TestU/https://tiktok.com/t/abc123/https://m.tiktok.com/v/123456789.htmlhttps://www.tiktok.com/@some.name/video/999999991?_r=1',
  );
  assert.deepEqual(
    group.items.map((v) => v.platform),
    ['douyin', 'tiktok', 'tiktok', 'tiktok', 'tiktok', 'tiktok'],
  );
  assert.equal(group.items[4].url, 'https://www.tiktok.com/@_/video/123456789');
  assert.equal(group.items[5].url, 'https://www.tiktok.com/@some.name/video/999999991');
  assert.deepEqual(group.errors, []);
});

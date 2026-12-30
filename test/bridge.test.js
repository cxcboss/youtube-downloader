'use strict';
const { test } = require('node:test'),
  assert = require('node:assert/strict');
const { createServer } = require('../server');
const { expand, downloadArgs, publicError } = require('../media');
const { classify } = require('../public/core');
const fs = require('node:fs'),
  path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const http = require('node:http');
const wait = (n) => new Promise((r) => setTimeout(r, n));
const sample = 'https://youtu.be/abcdefghijk';
const site = 'https://cxcboss.github.io';

async function serve(t, download, cloud = true) {
  const server = createServer({ cloud, download });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (url = sample, origin = cloud ? site : base) =>
    fetch(base + '/v3/jobs', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
    });
  async function run() {
    let response = await post();
    assert.equal(response.status, 202);
    let j = await response.json();
    for (let i = 0; i < 300 && !['ready', 'error'].includes(j.state); i++) {
      await wait(100);
      j = await (await fetch(base + '/v3/jobs/' + j.id)).json();
    }
    return j;
  }
  return { base, post, run };
}

test('cloud rejects unsupported hosts, malformed requests and foreign origins', async (t) => {
  const { base, post } = await serve(t, () => {
    throw Error('unexpected');
  });
  assert.equal((await post(sample, 'https://example.org')).status, 403);
  for (const url of [
    'http://127.0.0.1/',
    'https://cdn.example.org/test.mp4',
    'file:///etc/passwd',
    sample + ';id',
  ])
    assert.equal((await post(url)).status, 400);
  const cors = await fetch(base + '/v3/jobs', { method: 'OPTIONS', headers: { origin: site } });
  assert.equal(cors.headers.get('access-control-allow-origin'), site);
  assert.equal((await fetch(base + '/healthz')).status, 200);
  assert.equal((await fetch(base + '/')).status, 404);
});
test('short links stay on their own platform', async () => {
  const input = classify('https://v.douyin.com/abc/');
  const redirect = (dest) => async () => Response.redirect(dest);
  assert.equal(
    await expand(input, redirect('https://www.iesdouyin.com/share/video/123/?x=1')),
    'https://www.douyin.com/video/123',
  );
  for (const dest of ['https://127.0.0.1/a', 'https://example.com/clip.mp4', sample])
    await assert.rejects(expand(input, redirect(dest)));
});
test('silent fixture is rejected and no download ticket is issued', async (t) => {
  const { run } = await serve(t, async (j) =>
    fs.copyFileSync(path.resolve(__dirname, '../public/sample.mp4'), path.join(j.dir, 'video.mp4')),
  );
  const j = await run();
  assert.equal(j.state, 'error');
  assert.match(j.message, /音轨/);
  assert.ok(!j.ticket);
});
test('platform blocks, cookies and DRM are reported without private details', () => {
  assert.match(publicError('Fresh cookies required'), /平台限制/);
  assert.match(publicError('DRM protected'), /保护/);
  const args = downloadArgs(sample);
  assert.deepEqual(args.slice(-2), ['--', sample]);
  assert.ok(args.includes('--no-cookies'));
  assert.ok(args.includes('bv*+ba/b'));
});
test('real yt-dlp selects 1080p over 360p and merges the separate AAC track, including range delivery', async (t) => {
  const source = http.createServer((req, res) => {
    const data = tracks[req.url];
    if (!data) {
      res.writeHead(404);
      return res.end();
    }
    res.setHeader('Content-Length', data.length);
    res.end(data);
  });
  const tracks = {};
  source.listen(0, '127.0.0.1');
  await once(source, 'listening');
  t.after(() => source.close());
  const host = 'http://127.0.0.1:' + source.address().port;
  const { base, run } = await serve(t, async (j) => {
    const ffmpeg = (name, args) => {
      execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args, name], { cwd: j.dir });
      tracks['/' + name] = fs.readFileSync(path.join(j.dir, name));
    };
    ffmpeg('hd.mp4', [
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1920x1080:rate=12:duration=1',
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
    ]);
    ffmpeg('sound.m4a', ['-f', 'lavfi', '-i', 'sine=frequency=470:duration=1', '-c:a', 'aac']);
    ffmpeg('low.mp4', [
      '-i',
      'hd.mp4',
      '-i',
      'sound.m4a',
      '-vf',
      'scale=640:360',
      '-c:v',
      'libx264',
      '-c:a',
      'copy',
    ]);
    const formats = [
      { url: host + '/hd.mp4', ext: 'mp4', width: 1920, height: 1080, vcodec: 'h264', acodec: 'none' },
      { url: host + '/low.mp4', ext: 'mp4', width: 640, height: 360, vcodec: 'h264', acodec: 'aac' },
      { url: host + '/sound.m4a', ext: 'm4a', vcodec: 'none', acodec: 'aac', abr: 128 },
    ];
    fs.writeFileSync(
      path.join(j.dir, 'fixture.json'),
      JSON.stringify({
        id: 'test',
        title: 'test',
        webpage_url: sample,
        extractor: 'fixture',
        extractor_key: 'Fixture',
        formats,
      }),
    );
    const args = downloadArgs(sample).slice(0, -2).concat(['--load-info-json', 'fixture.json']);
    const p = spawn('yt-dlp', args, { cwd: j.dir, stdio: ['ignore', 'ignore', 'inherit'] });
    const [code] = await once(p, 'close');
    assert.equal(code, 0);
  });
  const j = await run();
  assert.equal(j.state, 'ready', j.message);
  assert.equal(j.height, 1080);
  const url = base + '/v3/files/' + j.id + '/' + j.ticket;
  assert.equal((await fetch(url.replace(j.ticket, 'f'.repeat(48)))).status, 404);
  const response = await fetch(url);
  assert.match(response.headers.get('Content-Disposition'), /attachment/);
  const bytes = Buffer.from(await response.arrayBuffer());
  const r = await fetch(url, { headers: { Range: 'bytes=5-60' } });
  assert.equal(r.status, 206);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), bytes.subarray(5, 61));
  const pcm = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', 'pipe:0', '-map', '0:a:0', '-f', 's16le', 'pipe:1'],
    { input: bytes },
  );
  assert.ok(pcm.some((v) => v !== 0));
});

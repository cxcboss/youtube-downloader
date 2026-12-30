'use strict';
const http = require('node:http'),
  path = require('node:path'),
  fs = require('node:fs'),
  os = require('node:os');
const { randomBytes } = require('node:crypto');
const { classify } = require('./public/core.js');
const media = require('./media.js');
const key = () => randomBytes(24).toString('hex');
const ttl = 15 * 60000,
  budget = 3 * 1024 ** 3;
const types = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};
function createServer({ cloud = false, download = media.download } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'video-v3-'));
  const jobs = new Map(),
    hits = new Map();
  let active,
    closed = false;
  function clean(j) {
    fs.rmSync(j.dir, { recursive: true, force: true });
  }
  function size() {
    let bytes = 0;
    for (const j of jobs.values()) {
      if (j.state === 'ready') bytes += j.size;
      else if (j.state === 'working') {
        for (const f of fs.readdirSync(j.dir))
          try {
            bytes += fs.lstatSync(path.join(j.dir, f)).size;
          } catch {}
      }
    }
    return bytes;
  }
  function sweep() {
    const now = Date.now();
    for (const [id, j] of jobs) {
      if (j.done && !j.streams && now - j.done > ttl) {
        clean(j);
        jobs.delete(id);
      }
      if (j.state === 'queued' && now - j.created > 20 * 60000) {
        j.state = 'error';
        j.message = '排队超时';
        j.done = now;
        clean(j);
      }
    }
    for (const [ip, h] of hits) if (now > h.end) hits.delete(ip);
    if (active && (now - active.start > 20 * 60000 || size() > budget)) active.controller.abort();
  }
  const timer = setInterval(sweep, 1500);
  timer.unref();
  async function pump() {
    if (closed || active) return;
    const j = [...jobs.values()].find((j) => j.state === 'queued');
    if (!j) return;
    active = j;
    j.state = 'working';
    j.message = '正在解析…';
    j.start = Date.now();
    j.controller = new AbortController();
    try {
      await download(j, j.controller.signal);
      j.message = '正在检查音视频…';
      const file = await media.verify(j, j.controller.signal);
      Object.assign(j, file, { state: 'ready', ticket: key(), message: '可以保存' });
    } catch (e) {
      j.state = 'error';
      j.message = /^[\u4e00-\u9fff]/.test(e.message) ? e.message : '解析失败，请检查链接';
      clean(j);
    } finally {
      j.done = Date.now();
      active = null;
      if (closed) fs.rmSync(root, { recursive: true, force: true });
      else setImmediate(pump);
    }
  }
  function view(j) {
    const { id, state, message, ticket, name, width, height } = j;
    return { id, state, message, ticket, name, width, height };
  }
  async function handle(req, res) {
    const p = req.url.split('?')[0],
      method = req.method,
      origin = req.headers.origin;
    const port = server.address().port;
    const local = ['127.0.0.1:' + port, 'localhost:' + port];
    const allowed = cloud ? ['https://cxcboss.github.io'] : local.map((h) => 'http://' + h);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'private, no-store');
    const json = (code, obj = {}) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(obj));
    };
    if (!cloud && !local.includes(req.headers.host)) return json(403);
    if (origin && allowed.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Vary', 'Origin');
    } else if (origin || method === 'POST' || method === 'OPTIONS') return json(403);
    if (method === 'OPTIONS') return json(204);
    if (method === 'GET' && p === '/healthz') return json(200, { version: 3 });
    if (
      !cloud &&
      method === 'GET' &&
      ['/', '/index.html', '/app.js', '/core.js', '/style.css', '/sample.mp4', '/probe.js'].includes(p)
    ) {
      const file = path.join(__dirname, 'public', p === '/' ? 'index.html' : p);
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] });
      return res.end(fs.readFileSync(file));
    }
    if (method === 'POST' && p === '/v3/jobs') {
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return json(415);
      let body = '',
        item;
      for await (const buf of req) {
        body += buf;
        if (body.length > 8192) return json(413);
      }
      try {
        item = classify(JSON.parse(body).url);
      } catch {
        return json(400);
      }
      if (item.kind !== 'platform') return json(400);
      sweep();
      const ip =
        (cloud && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;
      const count = hits.get(ip) || { n: 0, end: Date.now() + 60000 };
      hits.set(ip, count);
      if (
        ++count.n > 30 ||
        jobs.size >= 120 ||
        [...jobs.values()].filter((j) => !j.done).length >= 6 ||
        size() >= budget
      )
        return json(429);
      const id = key(),
        dir = path.join(root, id);
      fs.mkdirSync(dir, { mode: 0o700 });
      const j = {
        id,
        item,
        dir,
        state: 'queued',
        message: '正在排队…',
        created: Date.now(),
        streams: 0,
      };
      jobs.set(id, j);
      pump();
      return json(202, view(j));
    }
    const info = p.match(/^\/v3\/jobs\/([a-f0-9]{48})$/);
    if (method === 'GET' && info && jobs.has(info[1])) return json(200, view(jobs.get(info[1])));
    const file = p.match(/^\/v3\/files\/([a-f0-9]{48})\/([a-f0-9]{48})$/);
    if (file && ['GET', 'HEAD'].includes(method)) {
      const j = jobs.get(file[1]);
      if (!j || j.state !== 'ready' || j.ticket !== file[2]) return json(404);
      if (j.streams >= 4) return json(429);
      const headers = {
        'Content-Disposition': 'attachment; filename="' + j.name + '"',
        'Content-Type': types[path.extname(j.name)],
        'Accept-Ranges': 'bytes',
      };
      let start = 0,
        end = j.size - 1;
      if (req.headers.range) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
        if (!match || +match[1] > end || (match[2] && +match[2] < +match[1])) {
          res.setHeader('Content-Range', 'bytes */' + j.size);
          return json(416);
        }
        start = +match[1];
        if (match[2]) end = Math.min(end, +match[2]);
        headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + j.size;
      }
      headers['Content-Length'] = end - start + 1;
      res.writeHead(req.headers.range ? 206 : 200, headers);
      if (method === 'HEAD') return res.end();
      j.streams++;
      const stream = fs.createReadStream(j.file, { start, end });
      res.once('close', () => {
        stream.destroy();
        j.streams--;
      });
      stream.on('error', () => res.destroy());
      return stream.pipe(res);
    }
    json(404);
  }
  const server = http.createServer((req, res) =>
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }),
  );
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.on('close', () => {
    closed = true;
    clearInterval(timer);
    if (active) active.controller.abort();
    else fs.rmSync(root, { recursive: true, force: true });
  });
  return server;
}
if (require.main === module) {
  const cloud = process.env.CLOUD === '1';
  const server = createServer({ cloud });
  server.listen(Number(process.env.PORT) || 3001, cloud ? '0.0.0.0' : '127.0.0.1');
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.once(signal, () => {
      server.close();
      server.closeAllConnections();
    });
}
module.exports = { createServer };

/**
 * 已知缺陷测试页的静态服务。
 *
 *   npm run fixture                  # 缺陷版，http://localhost:4173
 *   FIXTURE_FIXED=1 npm run fixture  # 修复版，用于回归验证
 *
 * 也可以在地址后加 ?fixed=1 临时切到修复版。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../fixtures/carnival');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function createFixtureServer(options = {}) {
  const fixedByDefault = options.fixed === true || process.env.FIXTURE_FIXED === '1';
  const votes = { 1: 1284, 2: 1079, 3: 962 };
  const calls = { lottery: 0, signup: 0, vote: 0 };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const fixed = fixedByDefault || url.searchParams.get('fixed') === '1';

    if (url.pathname === '/__calls') return json(res, 200, calls);

    if (url.pathname === '/api/rank') {
      if (!fixed) return json(res, 500, { error: 'INTERNAL', message: 'rank service unavailable' });
      return json(res, 200, {
        list: [
          { name: '拿铁不加糖', score: 300 },
          { name: '早八续命', score: 280 },
          { name: '燕麦脑袋', score: 260 },
        ],
      });
    }

    if (url.pathname === '/api/vote' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        let id = '1';
        try {
          id = String(JSON.parse(body || '{}').id || '1');
        } catch {}
        calls.vote += 1;
        votes[id] = (votes[id] || 0) + 1;
        setTimeout(() => json(res, 200, { ok: true, count: votes[id] }), fixed ? 300 : 2800);
      });
      return;
    }

    if (url.pathname === '/api/quiz/submit' && req.method === 'POST') {
      req.resume();
      return setTimeout(() => json(res, 200, { ok: true }), 200);
    }

    if (url.pathname === '/api/signup' && req.method === 'POST') {
      req.resume();
      calls.signup += 1;
      return setTimeout(() => json(res, 200, { ok: true }), 200);
    }

    if (url.pathname === '/api/lottery' && req.method === 'POST') {
      req.resume();
      calls.lottery += 1;
      return json(res, 200, { ok: true, message: '恭喜获得新品尝鲜券' });
    }

    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    const target = path.join(ROOT, path.normalize(file));
    if (!target.startsWith(ROOT) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><meta charset="utf-8"><title>404</title><body style="font-family:sans-serif;padding:40px"><h1>404</h1><p>页面不存在</p></body>');
      return;
    }
    let content = fs.readFileSync(target);
    const ext = path.extname(target);
    if (ext === '.html' && fixedByDefault) {
      content = Buffer.from(content.toString('utf8').replace('<script src="/app.js">', '<script>window.__FIXTURE_FIXED__=true</script><script src="/app.js">'));
    }
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(content);
  });

  return { server, calls };
}

module.exports = { createFixtureServer };

if (require.main === module) {
  const port = Number(process.env.FIXTURE_PORT || 4173);
  const { server } = createFixtureServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`\nFixture page is ready: http://localhost:${port}/${process.env.FIXTURE_FIXED === '1' ? '  (fixed build)' : ''}\n`);
  });
}

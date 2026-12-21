/**
 * Builds the GitHub Pages site into docs/ (committed, published by .github/workflows/pages.yml):
 *   docs/index.html, docs/site/, docs/screenshots/   the website, from website/
 *   docs/demo/                                       the live demo, from demo/
 * Everything else under docs/ (architecture.md, assets/ …) is left alone.
 *
 *   npm run build:demo                 build from the committed snapshot in demo/
 *   npm run build:demo -- --snapshot   re-take the snapshot from data/ first
 *
 * The demo has no backend: demo/api.js replaces the studio's app/pages/studio/lib/api.js
 * and answers from the snapshot (demo/data/*.json + demo/public/shots/*.jpg).
 */
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const root = path.resolve(__dirname, '..');
const demoDir = path.join(root, 'demo');
const siteDir = path.join(root, 'website');
const outDir = path.join(root, 'docs');
const demoOutDir = path.join(outDir, 'demo');
const dataDir = path.join(demoDir, 'data');
const shotsDir = path.join(demoDir, 'public/shots');

// vite / vue come with the Elpis framework
const elpisDir = fs.realpathSync(path.join(root, 'node_modules/@fsiaonma/elpis'));
const elpisRequire = createRequire(path.join(elpisDir, 'package.json'));

/* ───────────── snapshot ───────────── */

function sanitizer(config) {
  const keep = new Set(config.keepQuery);
  const cleanUrl = (match, base, query) => {
    const kept = query
      .split('&')
      .filter((pair) => keep.has(pair.split('=')[0]))
      .join('&');
    return kept ? `${base}?${kept}` : base;
  };
  const text = (value) => {
    let out = value.replace(/(https?:\/\/[^\s"'\\?#，。、）)」]+)\?([^\s"'\\#，。、）)」]*)/g, cleanUrl);
    for (const [from, to] of config.replace) out = out.replace(from, to);
    return out;
  };
  const walk = (value) => {
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(item)]));
    return value;
  };
  return walk;
}

async function redactShots(config, sourceDir) {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  fs.rmSync(shotsDir, { recursive: true, force: true });
  fs.mkdirSync(shotsDir, { recursive: true });
  let blurred = 0;
  for (const file of fs.readdirSync(sourceDir).filter((name) => name.endsWith('.jpg'))) {
    const rules = config.blur.filter((rule) => rule.files.test(file));
    const rects = rules.flatMap((rule) => rule.rects || []);
    const keep = rules.flatMap((rule) => rule.keep || []);
    const source = fs.readFileSync(path.join(sourceDir, file));
    if (!rects.length) {
      fs.writeFileSync(path.join(shotsDir, file), source);
      continue;
    }
    const dataUrl = await page.evaluate(
      async ({ src, rects, keep }) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        for (const [x, y, w, h] of rects) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, y, w, h);
          ctx.clip();
          // the blur fades out at the image border; a solid base keeps the original from showing through there
          ctx.fillStyle = '#15171f';
          ctx.fillRect(x, y, w, h);
          ctx.filter = 'blur(26px)';
          ctx.drawImage(img, 0, 0);
          ctx.restore();
        }
        for (const [x, y, w, h] of keep) ctx.drawImage(img, x, y, w, h, x, y, w, h);
        return canvas.toDataURL('image/jpeg', 0.76);
      },
      { src: `data:image/jpeg;base64,${source.toString('base64')}`, rects, keep },
    );
    fs.writeFileSync(path.join(shotsDir, file), Buffer.from(dataUrl.split(',')[1], 'base64'));
    blurred += 1;
  }
  await browser.close();
  return blurred;
}

async function snapshot() {
  const config = require(path.join(demoDir, 'snapshot.config.js'));
  const sessionDir = path.join(root, 'data/sessions', config.sessionId);
  if (!fs.existsSync(sessionDir)) throw new Error(`data/sessions/${config.sessionId} not found`);
  const clean = sanitizer(config);

  const session = JSON.parse(fs.readFileSync(path.join(sessionDir, 'session.json'), 'utf8'));
  // same trimming the server applies before sending a session to the studio
  session.network = session.network.slice(-400);
  session.console = session.console.slice(-200);
  delete session.thread;
  session.thread = [];
  const events = fs
    .readFileSync(path.join(sessionDir, 'events.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const memoryFile = path.join(root, 'data/memory', `${session.productKey}.json`);
  const memory = fs.existsSync(memoryFile) ? JSON.parse(fs.readFileSync(memoryFile, 'utf8')) : null;
  if (config.entryUrl) {
    session.input.url = config.entryUrl;
    if (memory) memory.url = config.entryUrl;
  }

  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'session.json'), `${JSON.stringify(clean(session))}\n`);
  fs.writeFileSync(path.join(dataDir, 'events.json'), `${JSON.stringify(clean(events))}\n`);
  fs.writeFileSync(path.join(dataDir, 'memory.json'), `${JSON.stringify(clean(memory))}\n`);
  const blurred = await redactShots(config, path.join(sessionDir, 'shots'));
  console.log(`snapshot: ${config.sessionId} → demo/data (${session.steps.length} steps, ${events.length} events), ${fs.readdirSync(shotsDir).length} shots (${blurred} redacted)`);
}

/* ───────────── build ───────────── */

async function main() {
  if (process.argv.includes('--snapshot')) await snapshot();
  if (!fs.existsSync(path.join(dataDir, 'session.json'))) throw new Error('demo/data/session.json is missing; run with --snapshot');

  const { build } = elpisRequire('vite');
  const vuePlugin = elpisRequire('@vitejs/plugin-vue');
  const vue = vuePlugin.default || vuePlugin;

  // The website is hand-written static files, copied as they are. Only what the
  // website owns is replaced; the rest of docs/ stays.
  fs.mkdirSync(outDir, { recursive: true });
  for (const entry of fs.readdirSync(siteDir)) {
    if (entry === '.DS_Store') continue;
    fs.rmSync(path.join(outDir, entry), { recursive: true, force: true });
    fs.cpSync(path.join(siteDir, entry), path.join(outDir, entry), { recursive: true, filter: (src) => path.basename(src) !== '.DS_Store' });
  }
  fs.writeFileSync(path.join(outDir, '.nojekyll'), '');

  const studioApi = path.join(root, 'app/pages/studio/lib/api');
  await build({
    configFile: false,
    root: demoDir,
    base: './', // relative, so it works under https://<user>.github.io/<repo>/demo/
    plugins: [
      {
        // the studio reaches the backend through one module; the demo swaps it
        name: 'lens-demo-api',
        enforce: 'pre',
        async resolveId(source, importer) {
          if (!importer || !/\/api(\.js)?$/.test(source)) return null;
          const resolved = path.resolve(path.dirname(importer.split('?')[0]), source).replace(/\.js$/, '');
          return resolved === studioApi ? path.join(demoDir, 'api.js') : null;
        },
      },
      vue(),
    ],
    resolve: {
      alias: [
        {
          find: /^vue$/,
          replacement: path.join(path.dirname(elpisRequire.resolve('vue/package.json')), 'dist/vue.runtime.esm-bundler.js'),
        },
      ],
    },
    build: { outDir: demoOutDir, emptyOutDir: true, chunkSizeWarningLimit: 1500 },
    logLevel: 'warn',
  });

  const size = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).reduce((n, d) => {
      const p = path.join(dir, d.name);
      return n + (d.isDirectory() ? size(p) : fs.statSync(p).size);
    }, 0);
  console.log(`site built → docs/ (website) + docs/demo/ (live demo, ${(size(demoOutDir) / 1024 / 1024).toFixed(1)} MB)`);
}

main().catch((err) => {
  console.error(`build-demo failed: ${err.stack || err}`);
  process.exit(1);
});

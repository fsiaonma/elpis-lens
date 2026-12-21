/**
 * Builds the brand assets from one definition of the mark.
 *
 *   node scripts/build-brand.js
 *
 * SVG files are written directly; PNG files are rendered with the Chromium that
 * Playwright already installs for the app, so no extra tool is needed.
 *
 * Output:
 *   docs/assets/brand/   mark + logo (dark / light), hero, social preview
 *   app/public/static/   logo.png (favicon used by the page template)
 */
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs/assets/brand');
const STATIC = path.join(ROOT, 'app/public/static');

const CYAN = '#41E0D6';
const VIOLET = '#8F7BFF';
const INK = '#0B0F17';
const PAPER = '#F5F7FB';
const FONT = `'Inter','SF Pro Display','Helvetica Neue','PingFang SC','Microsoft YaHei',Arial,sans-serif`;

/** The mark: a lens over two spatial layers, with two perception nodes. 64×64 grid. */
function markBody({ id = 'g', tile = INK, light = false } = {}) {
  // on a light tile the gradient is deepened so the ring keeps its contrast
  const from = light ? '#12B5AC' : CYAN;
  const to = light ? '#6B55F0' : VIOLET;
  return `
  <defs>
    <linearGradient id="${id}" x1="10" y1="8" x2="54" y2="56" gradientUnits="userSpaceOnUse">
      <stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/>
    </linearGradient>
  </defs>
  ${tile ? `<rect width="64" height="64" rx="15" fill="${tile}"/>` : ''}
  <ellipse cx="32" cy="47" rx="21" ry="6.5" stroke="url(#${id})" stroke-width="1.5" opacity="${light ? 0.4 : 0.28}"/>
  <ellipse cx="32" cy="42.5" rx="17" ry="5.2" stroke="url(#${id})" stroke-width="1.5" opacity="${light ? 0.65 : 0.5}"/>
  <circle cx="32" cy="28" r="15" stroke="url(#${id})" stroke-width="5"/>
  <circle cx="32" cy="28" r="5.5" fill="url(#${id})"/>
  <path d="M44.5 15.5 50 10M19.5 15.5 14 10" stroke="url(#${id})" stroke-width="1.6" stroke-linecap="round" opacity=".75"/>
  <circle cx="51.5" cy="8.5" r="2.6" fill="${to}"/>
  <circle cx="12.5" cy="8.5" r="2.6" fill="${from}"/>`;
}

const svg = (width, height, viewBox, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}" fill="none" role="img" aria-label="Elpis Lens">${body}\n</svg>\n`;

const mark = (light) => svg(256, 256, '0 0 64 64', markBody({ tile: light ? PAPER : INK, light }));

/** Horizontal lockup: mark + wordmark. `light` means "for light backgrounds". */
function logo(light) {
  const text = light ? '#0B0F17' : '#F2F5FA';
  const sub = light ? '#5B6577' : '#8B95A7';
  return svg(
    660,
    128,
    '0 0 330 64',
    `${markBody({ tile: light ? PAPER : INK, light })}
  <text x="80" y="36" font-family="${FONT}" font-size="26" font-weight="650" letter-spacing="-.4" fill="${text}">Elpis Lens</text>
  <text x="81" y="53" font-family="${FONT}" font-size="9" font-weight="500" letter-spacing="1.1" fill="${sub}">EXPERIENCE · DISCOVER · EVOLVE</text>`,
  );
}

/** Wide banner used as README hero (1600×560) and GitHub social preview (1280×640). */
function banner({ width, height }) {
  const big = markBody({ id: 'hg', tile: '' });
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box;margin:0}
  body{width:${width}px;height:${height}px;background:${INK};font-family:${FONT};color:#F2F5FA;overflow:hidden;position:relative}
  .glow{position:absolute;inset:0;background:
    radial-gradient(620px 420px at 78% 46%, rgba(143,123,255,.20), transparent 70%),
    radial-gradient(520px 380px at 64% 70%, rgba(65,224,214,.13), transparent 70%)}
  .grid{position:absolute;inset:0;opacity:.5;background-image:
    linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px),
    linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px);
    background-size:40px 40px;mask-image:radial-gradient(900px 520px at 72% 50%,#000,transparent 75%)}
  .copy{position:absolute;left:${Math.round(width * 0.07)}px;top:50%;transform:translateY(-50%);width:${Math.round(width * 0.5)}px}
  .kicker{display:flex;align-items:center;gap:12px;font-size:${Math.round(height * 0.03)}px;letter-spacing:.22em;color:#8B95A7;font-weight:500}
  .kicker i{width:28px;height:1px;background:linear-gradient(90deg,${CYAN},${VIOLET})}
  h1{font-size:${Math.round(height * 0.155)}px;line-height:1.02;font-weight:680;letter-spacing:-.035em;margin-top:${Math.round(height * 0.04)}px}
  h1 span{background:linear-gradient(100deg,${CYAN},${VIOLET});-webkit-background-clip:text;color:transparent}
  .tag{margin-top:${Math.round(height * 0.04)}px;font-size:${Math.round(height * 0.05)}px;font-weight:500;color:#DCE2EC;letter-spacing:-.005em}
  .desc{margin-top:${Math.round(height * 0.03)}px;font-size:${Math.round(height * 0.034)}px;line-height:1.55;color:#8B95A7;max-width:${Math.round(width * 0.42)}px}
  .art{position:absolute;right:${Math.round(width * 0.075)}px;top:50%;transform:translateY(-50%);width:${Math.round(height * 0.74)}px;height:${Math.round(height * 0.74)}px}
  .art svg{width:100%;height:100%;overflow:visible;filter:drop-shadow(0 30px 60px rgba(65,224,214,.16))}
  </style></head><body>
  <div class="glow"></div><div class="grid"></div>
  <div class="copy">
    <div class="kicker"><i></i>BUILT ON ELPIS</div>
    <h1>Elpis <span>Lens</span></h1>
    <p class="tag">Experience. Discover. Evolve.</p>
    <p class="desc">An autonomous AI agent that experiences web products, discovers friction, and drives continuous improvement.</p>
  </div>
  <div class="art"><svg viewBox="0 0 64 64" fill="none">${big}</svg></div>
  </body></html>`;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(STATIC, { recursive: true });

  const files = {
    'mark-dark.svg': mark(false),
    'mark-light.svg': mark(true),
    'logo-dark.svg': logo(false),
    'logo-light.svg': logo(true),
  };
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(OUT, name), content);

  const browser = await chromium.launch();
  try {
    const shoot = async (html, width, height, target, transparent = false) => {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
      await page.setContent(html);
      await page.screenshot({ path: target, omitBackground: transparent });
      await page.close();
    };
    const wrap = (content, width, height) =>
      `<!doctype html><html><body style="margin:0;background:transparent"><div style="width:${width}px;height:${height}px">${content.replace(/width="\d+" height="\d+"/, 'width="100%" height="100%"')}</div></body></html>`;

    for (const size of [512, 192, 64, 32]) {
      await shoot(wrap(files['mark-dark.svg'], size, size), size, size, path.join(OUT, `mark-dark-${size}.png`), true);
    }
    await shoot(wrap(files['mark-light.svg'], 512, 512), 512, 512, path.join(OUT, 'mark-light-512.png'), true);
    await shoot(wrap(files['logo-dark.svg'], 1320, 256), 1320, 256, path.join(OUT, 'logo-dark.png'), true);
    await shoot(wrap(files['logo-light.svg'], 1320, 256), 1320, 256, path.join(OUT, 'logo-light.png'), true);
    await shoot(banner({ width: 1600, height: 560 }), 1600, 560, path.join(OUT, 'hero.png'));
    await shoot(banner({ width: 1280, height: 640 }), 1280, 640, path.join(OUT, 'social-preview.png'));
    // favicon referenced by the page template as /static/logo.png
    fs.copyFileSync(path.join(OUT, 'mark-dark-64.png'), path.join(STATIC, 'logo.png'));
  } finally {
    await browser.close();
  }
  for (const name of fs.readdirSync(OUT).sort()) console.log(`docs/assets/brand/${name}`);
  console.log('app/public/static/logo.png');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

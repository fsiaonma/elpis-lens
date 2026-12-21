#!/usr/bin/env node
/**
 * Sign in once by hand, so later sessions start signed in.
 *
 *   npm run browser:login -- https://example.com/
 *   npm run browser:login -- https://example.com/ --chrome     # use the installed Google Chrome
 *   npm run browser:login -- --clear                           # forget the saved state
 *
 * Lens drives its own Chromium, separate from the browser you use every day,
 * so it does not see the accounts you are signed in to there. This opens a
 * visible window of that Chromium. Sign in, pass any verification, then close
 * the window. Cookies and localStorage are written to
 * <data dir>/browser/state.json (file mode 0600), and every later session and
 * replay starts with them.
 *
 * The window keeps its own profile in <data dir>/browser/profile, so running
 * the command again for another site adds to what is already saved.
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('./lib/client');

try {
  process.loadEnvFile();
} catch {
  /* no .env file */
}

const dataDir = path.resolve(process.cwd(), process.env.LENS_DATA_DIR || './data');
const browserDir = path.join(dataDir, 'browser');
const stateFile = path.join(browserDir, 'state.json'); // keep in step with browserStatePath() in app/lens/store/stores.ts
const profileDir = path.join(browserDir, 'profile');

function saveState(state) {
  const tmp = `${stateFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(tmp, stateFile);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.clear) {
    fs.rmSync(browserDir, { recursive: true, force: true });
    console.log(`Removed the saved login state (${browserDir}).`);
    return;
  }
  const raw = args._[0];
  let url;
  try {
    url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('not http(s)');
  } catch {
    console.error('Usage: npm run browser:login -- <url> [--chrome]\n       npm run browser:login -- --clear');
    process.exit(2);
  }

  fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(browserDir, 0o700);
  } catch {
    /* ignored on Windows */
  }

  const { chromium } = require('playwright');
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
    viewport: null,
    locale: 'zh-CN',
    channel: args.chrome ? 'chrome' : undefined,
    args: ['--disable-blink-features=AutomationControlled'],
    // Ctrl+C is handled below, so the state is saved before the window goes away.
    handleSIGINT: false,
  });
  let saved = null;
  let closed = false;
  const page = context.pages()[0] ?? (await context.newPage());
  // not awaited: a slow page must not delay saving
  page.goto(url.toString(), { waitUntil: 'domcontentloaded' }).catch((error) => {
    if (!closed) console.error(`Could not open ${url}: ${String(error.message).split('\n')[0]}`);
  });

  console.log(`\nA browser window is open on ${url.host}.`);
  console.log('Sign in and pass any verification there, then close the window (or press Ctrl+C here).\n');

  // The state cannot be read once the window is gone, so it is saved while the window is open.
  const snapshot = async () => {
    const state = await context.storageState();
    saveState(state);
    saved = state;
  };
  const done = new Promise((resolve) => {
    context.on('close', resolve);
    process.on('SIGINT', resolve);
  });
  const loop = (async () => {
    while (!closed) {
      await snapshot().catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  })();

  await done;
  closed = true;
  await snapshot().catch(() => undefined);
  await loop;
  await context.close().catch(() => undefined);

  if (!saved) {
    console.error('Nothing was saved: the window closed before its state could be read.');
    process.exit(1);
  }
  const hosts = Array.from(new Set(saved.cookies.map((cookie) => cookie.domain.replace(/^\./, '')))).sort();
  console.log(`Saved ${saved.cookies.length} cookies for ${hosts.length} domain(s) to ${path.relative(process.cwd(), stateFile)}`);
  console.log('Sessions started from now on will use this state. Restarting the server is not needed.');
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});

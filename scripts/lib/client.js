/**
 * Minimal client for a running Elpis Lens server, shared by the scripts.
 */
const DEFAULT_SERVER = process.env.LENS_SERVER || `http://127.0.0.1:${process.env.PORT || 8086}`;

function parseArgs(argv) {
  const args = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!item.startsWith('--')) {
      args._.push(item);
      continue;
    }
    const [key, inline] = item.slice(2).split('=');
    if (inline !== undefined) args[key] = inline;
    else if (argv[index + 1] !== undefined && !argv[index + 1].startsWith('--')) args[key] = argv[(index += 1)];
    else args[key] = true;
  }
  return args;
}

function createClient(server = DEFAULT_SERVER) {
  const base = String(server).replace(/\/$/, '');
  async function call(path, body) {
    let res;
    try {
      res = await fetch(`${base}/api/lens/${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch (error) {
      throw new Error(`Cannot reach Elpis Lens at ${base} (${error.cause?.code || error.message}). Start it with "npm start" first.`);
    }
    const json = await res.json().catch(() => null);
    if (!json?.success) throw new Error(json?.message || `HTTP ${res.status}`);
    return json.data;
  }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /** Poll until the session leaves the running state, printing progress lines. */
  async function wait(id, { quiet = false, timeoutMs = 45 * 60_000 } = {}) {
    const startedAt = Date.now();
    let printed = 0;
    for (;;) {
      const session = await call(`session?id=${encodeURIComponent(id)}`);
      if (!quiet) {
        const events = await call(`session/events?id=${encodeURIComponent(id)}`).catch(() => []);
        for (const event of events.slice(printed)) {
          if (['phase', 'action', 'finding', 'task', 'guard', 'error', 'system'].includes(event.type)) {
            const time = new Date(event.at).toTimeString().slice(0, 8);
            console.log(`  ${time} ${event.type.padEnd(7)} ${String(event.text).replace(/\s+/g, ' ').slice(0, 140)}`);
          }
        }
        printed = events.length;
      }
      if (session.status !== 'running' && session.status !== 'queued') return session;
      if (Date.now() - startedAt > timeoutMs) throw new Error('Timed out waiting for the session');
      await sleep(3000);
    }
  }

  return { base, call, wait };
}

module.exports = { createClient, parseArgs, DEFAULT_SERVER };

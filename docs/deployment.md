# Deployment

Elpis Lens is a single Node.js process plus a Chromium it launches itself. It keeps its data in a directory of JSON files and needs no database.

## Requirements

- Node.js ≥ 22.12
- Chromium for Playwright (`npm run browser:install`). On a bare Linux server also install its system libraries: `npx playwright install --with-deps chromium`.
- Outbound access to your model endpoint and to the pages you want to experience.
- About 1 GB of free memory for the browser.

## Install and run

```bash
git clone https://github.com/fsiaonma/elpis-lens.git
cd elpis-lens
npm ci
npm run browser:install
npm run build                 # compiles app/ to dist/ and builds the Studio page

cp config/config.local.example.js config/config.local.js   # fill in apiKey
npm run serve                 # http://127.0.0.1:8086/view/studio
```

`npm start` is `build` followed by `serve`.

Put the model key in `config/config.local.js` (git-ignored). `npm start` runs with `_ENV=production`, and `config/config.prod.js` passes `config.local.js` through, so the same file works for `npm start` and `npm run dev`. Environment variables listed in the README and in `.env.example` still apply; a field set in `config.local.js` overrides them.

### Keep it running

Any process manager works. With systemd:

```ini
[Unit]
Description=Elpis Lens
After=network.target

[Service]
WorkingDirectory=/opt/elpis-lens
# Model key lives in config/config.local.js; EnvironmentFile is only needed
# if you prefer environment variables.
# EnvironmentFile=/opt/elpis-lens/.env
ExecStart=/usr/bin/node server.js
Restart=on-failure
User=lens

[Install]
WantedBy=multi-user.target
```

If the process stops while a session is running, that session is marked as interrupted at the next start; what it had collected stays readable.

## Access control

**Lens has no login.** Anyone who can reach the port can start sessions, read reports and use your model quota.

- By default it listens on `127.0.0.1`. Keep it that way on a personal machine.
- For a team, put it behind a reverse proxy that authenticates (SSO proxy, basic auth, VPN) and leave `IP=127.0.0.1`.
- The live view uses Server-Sent Events. Turn off response buffering for `/api/lens/session/stream` (for nginx: `proxy_buffering off;` and a long `proxy_read_timeout`).

## Network safety on a server

A server usually sits closer to internal systems than a laptop does, so the URL guard matters more here.

- Leave `LENS_ALLOW_PRIVATE=0`. Allow individual internal test hosts with `LENS_ALLOWED_HOSTS=host:port,...` instead.
- `198.18.0.0/15` is not blocked (see the README). If your network uses that range, add a firewall rule for the Lens host.
- As defence in depth, run Lens where the network itself cannot reach metadata services or admin interfaces: a separate subnet, a container network with egress rules, or a firewall.
- Leave `LENS_ALLOW_OFFSITE=0` unless you want the agent to follow links to other sites.

## Data

Everything is under `LENS_DATA_DIR` (default `./data`):

| Path | Content | Notes |
|---|---|---|
| `sessions/` | Journeys, screenshots, findings, reports | Screenshots show whatever the page showed, including data of a logged-in test account |
| `memory/` | Product memory | Back this up if you rely on regression |
| `secrets/` | Test credentials, mode 0600 | Never commit or share; delete when no longer needed |
| `trace/`, `threads/` | Elpis traces and follow-up threads | Traces contain prompts and page text after redaction |

Back up by copying the directory while no session is running. Delete a session or a product's memory from the Studio, or remove the files while the server is stopped.

Use a dedicated test account, never a personal or production admin account. Redaction masks known secret values and common token shapes; it cannot recognise every piece of personal data a page may display.

## Visible browser

`LENS_HEADLESS=0` opens a Chromium window on the machine that runs the server. This needs a display; on a headless Linux server use the live view in the Studio instead.

## Scheduled and CI use

Sessions can be started against a running server from the command line:

```bash
node scripts/run-experience.js https://staging.example.com/activity --scope observe --steps 30 --json > session.json
node scripts/run-experience.js --regress <productKey> --url https://staging.example.com/activity
```

The exit code is 0 when the session completed. A regression run calls no model and takes seconds to a few minutes; it is the cheap check to run on every build. Only one session runs at a time per server; a second start is refused while one is running.

## Upgrading

```bash
git pull
npm ci
npm run build
# restart the process
```

There is no data migration step at this version (0.1.x).

## Checking an installation

```bash
npm test                                   # unit + end-to-end with the scripted policy
npm run fixture &                          # demo page
LENS_ALLOWED_HOSTS=127.0.0.1:4173 npm start
npm run eval:fixture                       # runs a session on the demo page and scores it against the seeded defects
```

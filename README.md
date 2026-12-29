<p align="center">
  <img src="docs/assets/brand/hero.png" alt="Elpis Lens — Experience. Discover. Evolve." width="100%" />
</p>

<h1 align="center">Elpis Lens</h1>

<p align="center">
  An autonomous agent that uses your web product the way a person would,<br/>
  then reports what the experience was like, what to improve, and which bugs it could reproduce.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-41E0D6" alt="MIT license" /></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022.12-8F7BFF" alt="Node.js 22.12 or later" />
  <a href="https://github.com/fsiaonma/elpis"><img src="https://img.shields.io/badge/built%20on-Elpis%203.0.0-41E0D6" alt="Built on Elpis 3.0.0" /></a>
  <img src="https://img.shields.io/badge/browser-Playwright%20%C2%B7%20Chromium-8F7BFF" alt="Playwright and Chromium" />
</p>

<p align="center">
  <b>English</b> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://fsiaonma.github.io/elpis-lens/"><b>Website</b></a> ·
  <a href="https://fsiaonma.github.io/elpis-lens/demo/"><b>Live demo</b></a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-you-get">What you get</a> ·
  <a href="#action-scope-and-safety">Safety</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="docs/architecture.md">Architecture</a>
</p>

---

![Live view: the agent is using the page](docs/assets/screens/live.png)

<sub>A real session on the desktop page of Douyin Selected, the same one you can open in the <a href="https://fsiaonma.github.io/elpis-lens/demo/">live demo</a>. The frame in the centre is the live browser picture.</sub>

## Elpis 3.0.0 · Redact credentials from browser logs

Browser session → redaction → log summary

A simulated log line contains a token, a sample username and a page number. Mask known secrets and token values while keeping non-sensitive parameters. Coverage is pattern-based.

[`lens.redact`](https://fsiaonma.github.io/elpis-lens/site/business.html) · [Rules](sdd/elpis-3/business.md) · [Implementation](app/lens/security/redact.ts) · [Replay](scripts/business/replay.cjs)

From the repository root with Node.js 22.12+ and `@fsiaonma/elpis@3.0.0`, run the following checks. The replay uses synthetic data and a fixed model. It covers denial and answer correction. Production access and model quality need separate verification.

```sh
npm ci --ignore-scripts
npm run build:modules
npm run verify:impact
npm run verify:business
```

## Overview

Give Elpis Lens a URL. It opens the page in a real Chromium browser, works out what the product is for, plans a few journeys, and goes through them: clicking, scrolling, filling in forms. Every step is recorded with a screenshot, the page state, network, console and timing.

When it is done you have:

- the experience step by step, with the screenshots behind every statement;
- where it got stuck or confused, and why;
- concrete proposals, each with a way to verify the result;
- the defects it ran into, **replayed in a fresh browser** before any is called confirmed;
- what it learned about the product, kept for the next run.

### See a real session

The [live demo](https://fsiaonma.github.io/elpis-lens/demo/) is the Studio built as static files, answering from one recorded session on the desktop page of Douyin Selected (22 steps, 9 findings, 6 proposals, `qwen4-max`). You can [replay the run](https://fsiaonma.github.io/elpis-lens/demo/#/s/demo-replay) on a faster clock or [read its report](https://fsiaonma.github.io/elpis-lens/demo/#/s/s_mxwyzd5i0d8111). It makes no model calls; follow-up questions, re-verification and regression are disabled there. Account details were removed from the recording and the matching parts of the screenshots are blurred.

The recording is shown as it came out, including one wrong judgment: on the last two steps the site showed a slider CAPTCHA inside an iframe, and the agent reported the channel as "stuck on loading" instead of handing the page over.

### Why not a test suite

Test tools answer "does it still work the way the script says". They do not tell you that the rules link does nothing, that the form only says "invalid input", or that the page promises a coupon and delivers a lottery ticket. Someone has to go through the page to notice. Lens does that walk-through, on every build if you want, and writes down what it saw.

| | Scripted E2E / test platforms | Elpis Lens |
|---|---|---|
| Input | Test cases someone wrote | A URL (goal, audience, PRD, source are optional) |
| What runs | Fixed steps and assertions | An agent that decides the next step from what is on the page |
| Output | Pass / fail | Experience feedback, proposals, and bugs with evidence |
| Bugs | Assertion failures | Anomalies detected by the program, replayed to confirm |
| Next run | Same script | Starts from what it learned last time; can replay known issues |

Lens is not a test-case manager, a chatbot, a wrapper around a browser MCP, or a static screenshot reviewer.

## What you get

**A real walk-through.** Navigation, clicks, scrolling, form input, tabs and dialogs run in Chromium, in a mobile or desktop viewport, headless or visible.

**A plan that adapts.** The agent first states what the product is, marking each statement as *fact*, *stated by you* or *inferred*. It writes a short list of journeys to try and adds tasks when it finds something worth a closer look.

**Program and model kept apart.** The model decides what to try and what it means. The program executes, tracks state, detects anomalies, enforces budgets and loop limits, and replays paths. Detected anomalies: HTTP errors, script exceptions, dead clicks, waits with no feedback, horizontal overflow, clipped text, broken images, small tap targets, layout shift, slow loads.

**Verification before claims.** A bug is *confirmed* only if replaying its recorded path in a fresh browser context reproduces the same signal. Otherwise it is *suspected*, a *business limit*, *subjective* or *undetermined*, and labelled as such.

**A report built from evidence.** Annotated screenshots, step-by-step replays, before/after comparisons with a wireframe sketch of the proposal, the journey graph, performance numbers. The report is structured data rendered by fixed components; model-written HTML or scripts are never executed.

![Report](docs/assets/screens/report.png)

Every report answers six questions: how the experience is, why, where to improve, how, how to verify the improvement, and which bugs come first. Each statement is tagged *observed*, *judgment*, *risk hypothesis* or *expected benefit*. Expected benefits are never presented as results.

| Finding with evidence | Proposal with before / after |
|---|---|
| ![Finding](docs/assets/screens/finding.png) | ![Suggestion](docs/assets/screens/suggestion.png) |

| Replay any step | Product memory and regression |
|---|---|
| ![Replay](docs/assets/screens/replay.png) | ![Memory](docs/assets/screens/memory.png) |

**A person in the loop when it matters.** Logins and verification are handed to you in the live view; the agent waits, then continues.

**A conversation, not a one-off.** Ask a follow-up about any finding, have it re-verified, mark it agreed / disagreed / fixed / won't fix, continue exploring with a new focus, or run a regression that replays the known issues against a new build without calling the model.

**Memory.** Product understanding, known paths, open findings, your feedback and fix results are stored per product and handed to the next session.

## Quick start

Requirements: Node.js ≥ 22.12 and an API key for any OpenAI-compatible model with function calling.

```bash
git clone https://github.com/fsiaonma/elpis-lens.git
cd elpis-lens
npm install
npm run browser:install          # downloads Chromium for Playwright

cp config/config.local.example.js config/config.local.js   # fill in apiKey
npm start
```

Open <http://127.0.0.1:8086/view/studio>, paste a URL, press start.

`config/config.local.js` is git-ignored. The default endpoint is DashScope; to use another OpenAI-compatible service, set `baseURL` and `model` in that file. The quality of the findings follows the model: prefer the strongest general model your provider offers.

### Try it on the demo page

The repository includes an activity page with seeded defects.

```bash
npm run fixture                                # terminal 1: demo page on http://127.0.0.1:4173
LENS_ALLOWED_HOSTS=127.0.0.1:4173 npm start    # terminal 2
```

Local addresses are refused by default, so the demo host has to be allowed explicitly. Choose scope **interact** to let the agent fill in the quiz and the form.

### Without a model

```bash
LENS_MOCK=1 LENS_ALLOWED_HOSTS=127.0.0.1:4173 npm start
```

A scripted policy drives the browser in place of a model. Browser actions, evidence, anomaly detection and replay are real; the written judgments are templates, and the report says so. Good for a first look and for tests, not for insight.

### From the command line

```bash
npm run job:experience -- https://example.com/activity --scope observe --device mobile --steps 30
npm run job:experience -- --regress <productKey> --url https://staging.example.com/activity
```

Both talk to a running server. Exit code 0 means the session completed.

### Logins and verification: you take over

Lens drives its own Chromium, separate from the browser you use every day, so it does not see the accounts you are signed in to there. It also does not try to get past CAPTCHAs. When a page needs a person, the agent hands the page to you:

1. The session pauses and the Studio says it is your turn. This happens when the agent reaches a login it cannot complete (QR code, SMS code, third-party sign-in), when the program recognises a verification page, or when you press **Take over** yourself.
2. You click, drag and type directly in the live picture. Your input goes to the real page and is not recorded.
3. You press **Done, continue** and the agent carries on from the page you left.

Nothing has to be set up in advance, and it works the same on a remote server as on your own machine. Time spent in a takeover does not count against the session budget.

After a takeover, cookies and localStorage for that site are saved to `data/browser/`, so later sessions and bug replays on the same site start signed in. Deleting the product in *Memory* removes them.

Things to know:

- After you sign in, the agent acts as that account. Keep the scope on **observe** unless it is a test account.
- If nobody responds within `LENS_HANDOFF_WAIT_MINUTES` (default 3), the session continues without that part and the report says so. Runs with nobody watching are not held up more than once.
- A site may show its verification again to an automated browser, including after you have signed in.

## Action scope and safety

You choose how far the agent may go:

| Scope | Allowed |
|---|---|
| **observe** (default) | Navigate, scroll, click things without side effects. No form input, no submits. |
| **interact** | Also fill in and submit ordinary forms. Payment, prize draws, publishing and deleting stay blocked. |
| **authorized** | Nothing is blocked. Use only on a sandbox, a test environment, or with explicit permission. |

Blocked actions are recorded and listed in the report as parts that were not experienced.

- **SSRF**: Only `http(s)`. Loopback, private, link-local and cloud-metadata addresses are refused for the URL you enter and for every request the page makes, after DNS resolution. Allow specific hosts with `LENS_ALLOWED_HOSTS`.
- **Leaving the site**: Navigation to other sites is blocked unless `LENS_ALLOW_OFFSITE=1`.
- **Credentials**: A test account passed through the API is stored in `data/secrets/` (file mode 0600), never in the session, events, memory or traces. The model refers to a field by name (`secret: "password"`); the program fills in the value. Known values and common token shapes are masked in everything that is recorded.
- **Takeover and saved login state**: What you type during a takeover is forwarded to the page and not written to events, traces or reports. `data/browser/` (file mode 0600) holds live session cookies, one file per site. Treat it like a password, and never commit `data/`. Anyone who can open the Studio can take over a running session.
- **Prompt injection**: Page text is untrusted. It reaches the model inside marked data blocks, instructions aimed at an AI are removed and reported, and the action policy applies whatever the model asks for.
- **Local source (optional)**: Read-only, limited to `LENS_ALLOWED_LOCAL_ROOTS`, no symlinks out, secrets files skipped.

Known limit: `198.18.0.0/15` is not treated as private, because local proxy tools with fake-IP DNS map every public domain into it. If your internal network uses that range, do not expose Lens to untrusted users.

Lens has no login of its own. Run it on your machine or behind your own access control.

## Configuration

Model credentials belong in `config/config.local.js` (see [`config/config.local.example.js`](config/config.local.example.js)). The variables below override the defaults when set; a value written in `config.local.js` wins over them.

| Variable | Default | Meaning |
|---|---|---|
| `LLM_API_KEY` | – | Model key (falls back to `QWEN_API_KEY`, `DASHSCOPE_API_KEY`) |
| `LLM_BASE_URL` | DashScope compatible endpoint | Any OpenAI-compatible endpoint |
| `LLM_MODEL` | `qwen-plus` | Must support function calling |
| `LENS_MOCK` | `0` | `1` = scripted policy, no model |
| `LENS_LANG` | `zh` | Language the agents write in: `zh` or `en` |
| `LENS_HEADLESS` | `1` | `0` opens a visible Chromium window on the server machine |
| `LENS_ALLOWED_HOSTS` | – | Local/private hosts to allow, comma separated |
| `LENS_ALLOW_PRIVATE` | `0` | Allow all private addresses |
| `LENS_ALLOW_OFFSITE` | `0` | Let the agent follow links to other sites |
| `LENS_ALLOWED_LOCAL_ROOTS` | – | Directories a local source path may point into |
| `LENS_MAX_STEPS` / `LENS_MAX_MINUTES` / `LENS_MAX_TOKENS` | `36` / `12` / `800000` | Default budget of one session |
| `LENS_MAX_REPLAYS` | `6` | Replays used for bug verification per session |
| `LENS_HANDOFF_WAIT_MINUTES` | `3` | How long a takeover request waits for someone before the session moves on |
| `LENS_VISION_MODEL` | – | Optional vision model for the `look_at_page` skill |
| `LENS_DATA_DIR` | `./data` | Sessions, screenshots, memory, traces, secrets, login state |
| `PORT` / `IP` | `8086` / `127.0.0.1` | Server address |

Everything else is in [`config/config.default.js`](config/config.default.js). Deployment notes: [`docs/deployment.md`](docs/deployment.md).

## How it works

```mermaid
flowchart LR
  subgraph Studio["Experience Studio (Vue)"]
    L[Launch] --> V[Live view · journey · report · memory]
  end
  V <-- "REST + SSE" --> S

  subgraph Server["Elpis application (NestJS)"]
    S[Lens service] --> P[Pipeline]
    P -->|runs| A["8 Elpis agents"]
    A -->|call| K["17 skills<br/>notes, findings, plan, verdict…"]
    A -->|call| T["9 browser tools"]
    K --> R[Experience runtime<br/>state graph · signals · budget · loop guard]
    T --> R
    R --> G[Guards<br/>URL · action policy · redaction · injection]
    G --> B[Playwright · Chromium]
    R --> D[(data/<br/>sessions · shots · memory · trace · secrets)]
  end
  B --> W((Target page))
```

One session runs eight phases:

```mermaid
flowchart TD
  U[1 Understand the product<br/>product-analyst] --> PL[2 Plan journeys<br/>experience-planner]
  PL --> E[3 Explore in the browser<br/>explorer: perceive → decide → act → observe]
  E -->|adds tasks| E
  E --> VF[4 Verify by replay<br/>bug-detective]
  VF --> AN[5 Analyse the experience<br/>experience-analyst]
  AN --> AD[6 Propose improvements<br/>optimization-advisor]
  AD --> RP[7 Build the report<br/>program]
  RP --> M[8 Update product memory<br/>memory-curator]
  M -.next session.-> U
  RP -.follow-up · re-verify · continue · regression.-> E
```

More detail in [`docs/architecture.md`](docs/architecture.md).

### Built on Elpis

Lens is an ordinary [Elpis](https://github.com/fsiaonma/elpis) application and uses the framework as published (`@fsiaonma/elpis` 3.0.0):

- **Agents** in `app/agents/*.agent.ts`, **skills** in `app/skills/*.skill.ts`, **prompts** in `app/prompts/`, discovered by Elpis conventions.
- **Tools**: the browser tools are registered through `ToolRegistryService`.
- **Runtime**: every agent run goes through Elpis' LangGraph orchestrator, with its iteration limit, guardrail and thread memory (used for follow-up questions).
- **Model**: Elpis' `openai-compatible` provider; the offline policy is a custom `LlmProvider`.
- **Trace**: each run writes an Elpis trace file into `data/trace/`, viewable in the Studio's Trace drawer.
- **Server and front end**: Elpis' NestJS controllers and Vite/Vue page build.

Integration with the rest of the ecosystem, at its current level:

| | Status |
|---|---|
| Observe | Trace files in Elpis' format are written for every run. No direct push. |
| Eval | `npm run eval:fixture` scores a session against `fixtures/carnival/defects.json` (detected / filed / reproduced). |
| Sandbox | Not integrated. Isolation today is a fresh browser context per session and per replay, plus the guards above. |
| RAG / Context | Not used. Product memory is plain JSON per product. |

### Project layout

```
app/agents, app/skills, app/prompts   Elpis agents, skills and prompts
app/modules/lens                      HTTP API, browser tools, session lifecycle
app/lens/browser                      Playwright session, page perception, anomaly detection
app/lens/runtime                      Session state, state graph, budgets, loop guard
app/lens/pipeline                     The eight phases, report builder, memory, regression
app/lens/security                     URL guard, action policy, redaction, injection handling
app/lens/tests                        Unit tests and the end-to-end test
app/pages/studio                      Experience Studio (Vue 3)
fixtures/carnival                     Demo activity page with seeded defects
scripts                               Fixture server, CLI runner, eval, brand assets, site build
website, demo                         Website source and the live demo (recorded session + stand-in API)
docs, sdd                             Architecture, deployment, spec / plan / tasks
```

## What has been verified

These are the runs behind the screenshots, not benchmarks.

- **Bundled demo page with seeded defects** (`fixtures/carnival`, scope *interact*, `deepseek-chat`, 35 steps): all 7 seeded engineering defects were detected and filed, 6 of them reproduced by replay; both seeded experience problems were reported. Score it yourself with `npm run eval:fixture`.
- **A public event page** (`githubuniverse.com`, scope *observe*, desktop, 20 steps): completed with 16 findings and 6 proposals, including a login wall on the way to the recordings that the landing page does not mention. One navigation leaving the site was blocked and listed as a boundary.
- **A public video site** (`douyin.com/jingxuan`, scope *observe*, desktop, `qwen4-max`, 22 steps): 9 findings and 6 proposals; a person took over once to sign in. The token budget ran out with 4 of 7 tasks not walked, and one of three engineering findings was reproduced by replay. This is the session in the live demo.
- **Regression**: against the demo page's fixed build (`?fixed=1`), the issues fixed there came back "not observed", the others "still present", with 0 model calls.

![Public page](docs/assets/screens/replay-public-page.png)

Model runs are not deterministic; a different model or run will word things differently and may find a different subset.

**Cost to expect:** in these runs a 20–36 step session used roughly 0.6–1.1 million tokens. The fixture and event-page runs took 4–5 minutes; the Douyin run took about 22 minutes, part of it waiting for the sign-in. Budgets for steps, minutes and tokens are enforced per session.

## Limits today

- Web pages only, Chromium only. No real devices, no in-app webviews.
- Without a vision model, judgments come from page structure, text and layout checks, not from how the page looks. The report states this.
- The agent does not pass CAPTCHAs, SMS codes or third-party login by itself; it [hands the page to you](#logins-and-verification-you-take-over). With nobody watching, those parts are skipped and reported as not experienced.
- Verification pages are recognised from the page title and text. A CAPTCHA inside a cross-origin iframe is not detected yet, so the agent may misread it (see the live demo, steps 21–22).
- One session at a time per server.
- Findings are an agent's judgment, not user data. Proposals carry expected value, not measured results.
- Token use is high (see above); the explorer re-reads the page every step.

## Roadmap

- Lower token use per step (page diffing, tighter context).
- More page types beyond activity pages: multi-step apps, logged-in products.
- Vision checks as a first-class signal when a vision model is configured.
- Extend the Elpis Observe and Eval checks to more sessions.
- WebKit / Firefox and device profiles.
- Scheduled runs and build-to-build comparison.

## Development

```bash
npm run dev          # server with TypeScript watch
npm run dev:web      # front end build in watch mode
npm test             # unit tests + end-to-end (real Chromium, scripted policy, ~1 min)
LENS_SKIP_E2E=1 npm test    # unit tests only
npm run build:demo          # website + live demo into docs/ (GitHub Pages)
```

The end-to-end test starts a real server and the demo page, runs a whole session, and checks evidence, replay verification, rejected URLs, credential isolation, memory and regression.

## Contributing

Issues and pull requests are welcome. Please:

1. Run `npm test` before opening a pull request.
2. Keep the split: decisions that need judgment go to agents; execution, state and verification stay in code.
3. Add or update a seeded defect in `fixtures/carnival` when you add a detector, so it can be evaluated.
4. Do not commit anything from `data/`; it may contain page content and credentials.

## License

[MIT](LICENSE)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/logo-dark.png" />
    <img src="docs/assets/brand/logo-light.png" alt="Elpis Lens" width="280" />
  </picture>
</p>

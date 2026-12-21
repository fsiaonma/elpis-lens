# Elpis Lens — Tasks

## Done

- [x] Read Elpis and its ecosystem conventions; project skeleton as an Elpis application
- [x] Data contracts (`app/lens/contracts/types.ts`)
- [x] Safety: URL guard, action policy, redaction, injection handling, isolated secret store
- [x] Browser session on Playwright + Chromium: actions, perception, layout checks, console / network / performance capture, screencast, request guard, mobile and desktop viewports, headed and headless
- [x] Experience runtime: state graph, signals, budgets, loop guard, persistence, events
- [x] 8 browser tools registered with Elpis; 17 skills; 8 agents and prompts
- [x] Pipeline: understand, plan, explore, verify, analyze, advise, report, memory
- [x] Replay verification and bug classification; program fallback for unclaimed signals
- [x] Structured report with six answers, perspectives, typed blocks, boundaries
- [x] Product memory, recurrence matching, human feedback on findings and proposals
- [x] Follow-up questions, re-verify, continue exploring, regression by replay
- [x] Optional read-only local source access
- [x] Offline scripted policy (`LENS_MOCK=1`)
- [x] Experience Studio: launch, live view, journey graph, step inspector, replay, report, finding and proposal blocks, wireframe comparison, memory, trace drawer, language and reduced-motion switches
- [x] Fixture page with seeded defects, fixed build, scoring script, CLI runner
- [x] Unit tests and end-to-end test
- [x] Validation with a real model on the fixture and on a public event page
- [x] Brand assets, README (English and Chinese), architecture and deployment documents

## Open

- [ ] Reduce explorer token use (page diffing, smaller per-step context)
- [ ] Round 2 of "continue" can restate, from the user's perspective, issues already filed as engineering bugs; tighten de-duplication across perspectives
- [ ] Wording of the boundary for blocked off-site navigation (currently grouped with scope blocks)
- [ ] Vision checks as signals when a vision model is configured (not validated with a real vision model yet)
- [ ] Logged-in flows validated with a real test account on a real site
- [ ] Direct integration with `elpis-eval`, `elpis-observe`, a sandbox runtime
- [ ] WebKit / Firefox, device profiles
- [ ] Concurrent sessions
- [ ] Scheduled runs and build-to-build comparison

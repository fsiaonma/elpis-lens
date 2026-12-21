# Elpis Lens — Plan

How the spec is met. Details are in `docs/architecture.md`; this file records the decisions.

## Decisions

| Topic | Decision | Reason |
|---|---|---|
| Framework | One Elpis application (`@fsiaonma/elpis` 2.x), agents / skills / prompts by convention, browser tools through `ToolRegistryService` | R4; no fork, no private API except loading the trace service |
| Orchestration | A program pipeline of eight phases calls one agent per phase; exploration is one short agent run per task | Bounded context, budgets checked between runs, failures stay local |
| Agent output | Agents write through skills that validate input; finishing skills end the run | Elpis does not validate tool arguments; free text is not parsed |
| Browser | Playwright + Chromium, one context per session, a fresh one per replay | Real rendering, isolation, replay from a clean state |
| Perception | Compact text with element references plus in-page layout checks; optional vision model | Token cost and accuracy; works without a vision model |
| Anomalies | Detected by the program as signals with stable signatures | Basis for de-duplication, evidence and replay comparison |
| Bug verification | Replay the recorded path and look for the same signature; only then "confirmed" | R8, acceptance 8 |
| Safety | URL guard on entry, navigation and sub-requests; action policy by scope; redaction; injection handling; isolated secret store | S1–S5 |
| Report | Structured model built by the program from findings; typed blocks; whitelisted wireframe nodes | R5–R8 |
| Memory | JSON per product key (host + path); findings matched by fingerprint | Lightweight, inspectable |
| Regression | Deterministic replay of stored paths, no model | Cheap enough for every build |
| Live view | SSE with throttled session sync, activity events and screencast frames | Acceptance 4 |
| Offline mode | `LENS_MOCK=1`, a scripted `LlmProvider` | Tests and first look without a key; declared in the report |
| Ecosystem | Elpis trace files for Observe; fixture scoring script for Eval; Sandbox and RAG not integrated | Real maturity, no forced dependency |

## Phases and owners

understand (`product-analyst`) → plan (`experience-planner`) → explore (`explorer`) → verify (`bug-detective`) → analyze (`experience-analyst`) → advise (`optimization-advisor`) → report (program) → memory (`memory-curator`). Follow-up questions: `experience-guide`.

## Verification strategy

- Unit tests for what must not regress silently: URL guard, action policy, redaction, injection handling, identity, signal grouping, skill input, secret store, local source access.
- One end-to-end test with a real server, real Chromium, the fixture page and the scripted policy: full loop, evidence, replay verification, rejected URLs, credential isolation, memory, feedback, regression.
- `fixtures/carnival`: an activity page with seeded defects listed in `defects.json`, a fixed build behind `?fixed=1`, and `scripts/eval-fixture.js` to score a session.
- Manual runs with a real model on the fixture and on a public page; screenshots in the README come from those runs.

## Risks and how they are handled

| Risk | Handling |
|---|---|
| Model invents findings | Findings must cite existing steps; "confirmed" requires replay; statements carry an epistemic tag; boundaries are computed by the program |
| Dead loops | Repeat limit per state and action, bounded runs per task, capped dynamic tasks, step / time / token budgets |
| Token cost | Short runs, compact perception, digests instead of raw pages for analysis; still high, on the roadmap |
| Side effects on live pages | Default scope is observe; risky targets blocked in interact; authorised scope is explicit |
| Injection through page text | Marked data blocks, removal of AI-directed instructions, policy independent of the model |
| Flaky reproduction | Result `inconclusive` / `not_reproduced` is reported as such; class stays "suspected" |

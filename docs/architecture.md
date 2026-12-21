# Architecture

Elpis Lens is one Elpis application: a NestJS server that runs agents, drives a browser, and serves the Experience Studio page. This document explains how the parts fit and why they are split the way they are.

## The rule behind the split

> The model handles what is uncertain. The program handles execution, state and verification.

| Decided by the model | Done by the program |
|---|---|
| What this product is for | Opening pages, clicking, typing, scrolling |
| Which journeys to try, and what to try next | Page perception: which elements exist, where, and whether they can be used |
| How a step felt to a user, and why | State identity and the journey graph |
| Which anomalies matter and how they relate | Detecting anomalies (signals) |
| What to change and how to verify it | Budgets, loop limits, action policy, URL guard |
| What is worth remembering | Replaying a path and comparing signals |
| | Assembling the report, storing memory |

Two consequences follow. An agent cannot claim something the program did not record: findings must cite steps that exist, and a bug is "confirmed" only after a successful replay. And a confused or manipulated model cannot do harm outside the policy: every browser action passes the same guards no matter who asked for it.

## Components

```
app/modules/lens/
  lens.controller.ts        REST + SSE API under /api/lens
  lens.service.ts           Session lifecycle, input validation, follow-up, feedback, regression
  browser-tools.service.ts  Registers the 9 browser tools (8 actions and browser_ask_human, the takeover request) with Elpis' ToolRegistryService

app/agents/                 8 agent definitions (name, prompt, allowed skills and tools)
app/skills/                 17 skills: how agents write results into the session
app/prompts/                Prompts; shared rules in shared.ts

app/lens/
  contracts/types.ts        The data model shared by server and Studio
  browser/session.ts        Playwright session: actions, capture, screencast, request guard
  browser/page-scripts.ts   In-page perception and layout checks
  runtime/                  ExperienceRuntime: state graph, signals, budgets, loop guard, persistence
  pipeline/                 The eight phases, briefs for each agent, report, memory, regression
  security/                 url-guard, action-policy, redact, injection
  source/                   Optional read-only access to local source code
  store/                    JSON file stores
app/llm/mock-llm.ts         Offline scripted policy (an Elpis LlmProvider)
app/pages/studio/           Experience Studio (Vue 3)
```

## One session, phase by phase

| # | Phase | Agent | What happens |
|---|---|---|---|
| 1 | understand | `product-analyst` | Opens the page, reads it, and writes the product understanding. Each statement is `fact`, `stated` (from your input) or `inferred`. |
| 2 | plan | `experience-planner` | Writes a short list of journeys. Inherits known paths and open findings from memory. |
| 3 | explore | `explorer` | One short run per task: observe → decide → act → observe. Notes experience as it goes, flags issues, may add tasks. |
| 4 | verify | `bug-detective` | Groups signals into bugs, replays their paths, classifies each. Signals nobody picked up are filed by the program as a fallback. |
| 5 | analyze | `experience-analyst` | Experience and product findings, and the three-perspective verdict. |
| 6 | advise | `optimization-advisor` | Proposals with current state, evidence, analysis, change, expected value, priority and validation; optionally a wireframe. |
| 7 | report | program | Builds the structured report and the analysis boundaries. |
| 8 | memory | `memory-curator` | Keeps what is worth knowing next time. |

The eighth agent, `experience-guide`, answers follow-up questions about a finding or the report, on its own Elpis thread.

Continue, re-verify and regression reuse the same parts: *continue* plans and explores again with a new focus on top of the existing session, then re-runs the later phases; *re-verify* replays one finding; *regression* replays every known finding that has a stored path and calls no model.

## How agents run on Elpis

Each phase calls Elpis' LangGraph orchestrator with an agent name and a brief built by `pipeline/briefs.ts`. The agent can only use the skills and tools listed in its definition. A run ends when the agent calls its finishing skill (`submit_plan`, `complete_task`, `submit_verdict`, …), which marks the episode finished; the runner then stops the run. Elpis' `maxIterations` bounds a run that never finishes.

Skills validate their own input and throw readable errors, which the model sees and can correct. Results are written to the session through `ExperienceRuntime`, never returned as free text to be parsed.

Exploration is split into short runs, one per task, instead of one long conversation. Context stays small, a run that goes wrong costs little, and the program can re-check budgets between runs.

## Perception

`browser_observe` returns a compact text description of the page, not the DOM: title, URL, visible text in reading order, and the interactive elements with a short reference (`e12`), role, name, state and position. References are valid for the current observation; the program resolves them to elements and refuses stale ones.

The same pass runs layout checks in the page: horizontal overflow, clipped text, overlapping clickable elements, small tap targets, broken images. Results become *signals*.

An optional vision model (`look_at_page`) can answer a question about a screenshot. It is off unless configured, and the report says when it was not used.

## Signals and verification

A signal is an anomaly the program observed: `http_error`, `page_error`, `console_error`, `request_failed`, `slow_request`, `dead_click`, `no_feedback_wait`, `broken_image`, `horizontal_overflow`, `small_tap_target`, `clipped_text`, `overlap`, `slow_load`, `layout_shift`, `navigation_error`, `dialog`, `blocked_action`. Each has a stable signature, so the same anomaly seen twice is one thing, and a replay can be compared with the original.

To verify a bug, the program replays the recorded steps that led to it in a fresh browser and checks whether a signal with the same signature appears. The result is `reproduced`, `not_reproduced` or `inconclusive` (for example when a step could not be repeated). Bug classes:

- `confirmed` — reproduced by replay. The program downgrades a "confirmed" claim that has no successful replay.
- `suspected` — observed, not reproduced or not replayable.
- `business_limit` — the product refusing on purpose (quota reached, login required).
- `subjective` — a matter of taste or convention.
- `undetermined` — not enough evidence.

## State graph, loops and budgets

Every observed page is reduced to a state identity (URL path plus a digest of its structure and key content), so revisiting the same screen is recognised. States and the actions between them form the journey graph shown in the Studio.

Loop guard: the same action on the same state with no effect is refused after `explore.maxRepeat` tries, and the agent is told why. Tasks have a bounded number of runs; dynamically added tasks are capped.

Budgets for steps, minutes and tokens are checked before every action and between runs. When one is exhausted, exploration stops, later phases still run on what was collected, and the report states which limit ended the session.

## Safety

See the README for the user-facing rules. In code:

- `security/url-guard.ts` — scheme check, blocked hostnames, DNS resolution, private ranges for IPv4 and IPv6 (including IPv4-mapped forms). Applied to the entry URL, to navigations, and to every request the page makes through a Playwright route handler.
- `security/action-policy.ts` — classifies the target of an action (payment, lottery, publish, delete, submit, auth…) from its name, role, type and form context, and decides by scope.
- `security/redact.ts` — masks known secret values and common credential shapes in URLs, console text, network records and page text before anything is stored or sent to the model.
- `security/injection.ts` — wraps page text in a marked block, neutralises forged markers, removes sentences that address an AI and reports them.

Test credentials live in `data/secrets/<productKey>.json` (mode 0600). The model never sees them; it asks to fill a field by secret name.

## Report

The report is data (`ExperienceReport` in `contracts/types.ts`): headline, three perspective verdicts, six answers, a list of typed blocks, boundaries and coverage. Blocks reference findings and suggestions by id; each finding has a presentation hint (`replay`, `annotation`, `journey`, `perf`, `repro`) that the Studio maps to a component.

Proposal sketches are a small tree of whitelisted node types rendered as text and boxes by `WirePrototype.vue`. Nothing written by a model is inserted as HTML or evaluated.

Boundaries are computed by the program: which inputs were missing, what was blocked, which tasks did not run, which limit stopped the session, whether a vision model was used, whether the scripted policy was used.

## Memory

`data/memory/<productKey>.json` holds, per product: the latest understanding, learnings (product facts, paths, cautions), findings with status and reproduction path, suggestions, human feedback, and a list of sessions. The product key is derived from host and path.

At the start of a session the relevant parts are placed in the briefs. Findings are matched across sessions by fingerprint, so a known issue is recognised as a recurrence rather than filed again, and an issue marked fixed that shows up again is reported as such.

## Storage

Plain JSON files under `LENS_DATA_DIR`, written atomically:

```
sessions/<id>/session.json   journey, evidence, findings, suggestions, report
sessions/<id>/events.jsonl   activity log
sessions/<id>/digests.json   page digest per step, for later analysis
sessions/<id>/shots/*.jpg    screenshots
memory/<productKey>.json     product memory
secrets/<productKey>.json    test credentials (0600)
trace/, threads/             Elpis traces and threads
```

## Live view

While a session runs, the server streams Server-Sent Events: `sync` (session data, throttled), `activity` (decisions, actions, observations), `frame` (JPEG frames from Chromium's screencast) and `done`. The Studio reconnects and resumes from the stored session if the page is reloaded.

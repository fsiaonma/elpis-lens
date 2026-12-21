# Elpis Lens — Spec

Status: implemented for version 0.1.0. This file records what the product must do; `plan.md` records how, `tasks.md` what was done and what is open.

## Positioning

Elpis Lens（体验之镜）is a product-experience agent with testing ability. *Experience. Discover. Evolve.*

- Experience is the core, testing is a capability, optimisation is the value, evolution is the goal.
- It is not a test-management platform, a chatbot, a browser-MCP wrapper, a test-case generator, a report system, or a static screenshot analyser.
- Independent and generic: no company-specific business, private data or internal framework.

## Scope of phase 1

Web activity pages: H5 marketing pages, annual reports, surveys, quizzes, votes, landing pages. The design must not prevent other page types later.

## Input

Required: a URL. Optional: project name, goal, audience, PRD, design notes, Git repository or local source path, test account, focus scenarios, allowed action scope.

- R1. A URL alone is enough to start.
- R2. When material is missing, the report states the boundary and the basis of inference. Nothing is invented.

## Perspectives and priority

User, product, engineering. Order of emphasis: experience feedback > product proposals > engineering defects; severe bugs and blockers are always highlighted.

## Agent flow

Understand the product → plan → start a real browser → perceive → decide → act → observe → analyse → add tasks dynamically → verify issues → propose improvements → update long-term memory.

- R3. The page is really operated in a browser. No conclusions from static analysis alone.
- R4. The loop runs on Elpis agents, skills, tools and runtime.

## Modules

| Module | Requirement |
|---|---|
| Browser tools | Playwright + Chromium: navigate, click, scroll, form input, screenshot, semantic read, interactive-element detection, console / network / performance capture, state handling, mobile viewport, record and replay; headed and headless; watchable live |
| Product understanding | Statements separated into fact / stated / inferred |
| Experience planner | A plan that changes during the session |
| Exploration agent | State graph, loop guard, budget, recovery, termination |
| Experience analyzer | Experience findings with evidence |
| Optimization advisor | Current experience, evidence, analysis, proposal, expected value, priority, validation; optional prototype clearly separated from the real page |
| Bug detector | Classes: confirmed / suspected / business limit / subjective / undetermined |
| Evidence validator | Evidence chain and replay |
| Experience memory | Understanding, history, findings, proposals, human feedback, fix results; inherited by each run |

## Experience Studio

Dark, technical, restrained cyan and violet, refined 2.5D. The live browser picture is the visual centre. Journey graph, evidence linking, agent status, before/after comparison, interactive replay, reduced-motion setting. Not an admin dashboard.

## Report

- R5. One structured data model rendered by front-end components. Model-generated HTML or JavaScript is never executed.
- R6. Presentation depends on the kind of finding.
- R7. It answers six questions: how is the experience, why, where to improve, how, how to verify the value, which bugs first.
- R8. It distinguishes real observation, judgment, risk hypothesis and expected benefit. Unverified uplift is never presented as achieved.
- R9. Follow-up questions, re-verification, continued exploration and regression are supported.

## Engineering principles

- AI for uncertain decisions; deterministic code for execution, state and verification.
- Address: perception accuracy, exploration effectiveness, state de-duplication, coverage, bug judgment and reproduction, hallucination, token budget, dead loops, memory inheritance.
- Reuse the Elpis ecosystem; provide Observe / Eval / Trace / Sandbox integration points at their real maturity without forcing dependencies.
- Lightweight local persistence.

## Safety

- S1. Actions only on authorised pages and within the allowed scope.
- S2. Payment, prize draws, real data submission, publishing and deleting need a sandbox, a test environment or explicit authorisation.
- S3. URL input must not enable SSRF or unauthorised access to internal networks.
- S4. Test accounts, cookies and tokens are stored in isolation and never appear in public logs, reports or the repository.
- S5. Page content is untrusted data; prompt injection from it must be prevented.

## Brand and documentation

Lens-centred icon (dark base, cyan-to-violet gradient, spatial layers, perception nodes, legible when small). SVG and PNG logo, favicon, dark and light variants, README hero, social preview. Bilingual README whose content matches what is implemented; no invented features, metrics, demos or star counts. MIT licence.

## Acceptance

1. A real URL starts an experience.
2. The full agent loop runs on Elpis.
3. A real browser is used.
4. The process can be watched live.
5. Tasks are adjusted dynamically.
6. Feedback is based on evidence.
7. Proposals are concrete.
8. Real bugs are found and reproduction is attempted.
9. Screenshot annotation, replay and journey graph exist.
10. The dynamic report is designed, not a dump.
11. Understanding and human feedback persist.
12. Verified on a real activity page and on a test page with known defects.
13. Brand assets and README are delivered.

## Out of scope for this version

Permissions and multi-user collaboration, commercial features, heavy infrastructure, native apps, browsers other than Chromium.

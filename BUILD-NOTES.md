# Build notes

This file documents the 0.3.0 architecture, routes, data model, settings, question-writing pipeline, failure handling, and hosting setup.

## Code layout

Each area lives in small single-purpose files.

- **Routing and access:** `http.ts` dispatches to `http-api.ts`, `http-home.ts`, `http-guest.ts`, `http-desk.ts`, and `http-manager.ts`. Role checks live in `hosted.ts`, `roles.ts`, and `access.ts`. Entry points are `server.ts` locally and `api/index.ts` on Vercel.
- **Pages and copy:** Views live in `home-views.ts`, `guest-views.ts`, `desk-view.ts`, `manager-view.ts`, `generation-view.ts`, `rules-view.ts`, `door.ts`, and `lost-view.ts`. Copy sits in `text.home.ts`, `text.guest.ts`, `text.desk.ts`, `text.manager.ts`, and `text.shared.ts`.
- **Storage and rules:** `store.ts` coordinates `store-bookings.ts`, `store-attempts.ts`, `store-desk.ts`, `store-manager.ts`, `store-quizzes.ts`, `withdraw.ts`, `idempotency.ts`, and `demo-date.ts`. Pure logic sits in `scoring.ts`, `stay.ts`, `triage.ts`, `message.ts`, `evidence.ts`, `topics.ts`, `rule-registry.ts`, `learning.ts`, and `selection.ts`.
- **AI pipeline:** `generation.ts` coordinates `generation-request.ts`, `generation-round.ts`, `generation-checks.ts`, `generation-question.ts`, `generation-store.ts`, `generation-public.ts`, `ai-clients.ts`, `provider-call.ts`, `deadline.ts`, `run-log.ts`, `rule-source.ts`, and `judge-rubrics.ts`.

## Routes and access control

`src/roles.ts` maps every parsed pathname to `public`, `desk`, `manager`, or `unknown` (404). One signed cookie is active per browser (`origin + "/" + role`, Secure, HttpOnly, SameSite=Lax); switching roles replaces it, and `POST /sign-out` clears the cookie in this browser (a copied session cookie remains valid for up to `demoAccess.sessionDays`, 3 days, unless the code changes). API callers may also pass the role code as the HTTP Basic password. Wrong codes pause for 1 second.

On `127.0.0.1` with neither `DESK_ACCESS_CODE` nor `MANAGER_ACCESS_CODE` set, both staff roles open locally and say so. Online, a missing, short (under 20 characters), or duplicated code closes that role. API errors return `{ "error", "message" }` with standard statuses (400, 401, 403, 404, 409, 421, 502 to 504).

| Role | Routes |
| --- | --- |
| Public | `GET /`, `POST /try`, `GET /rules/:id`, `GET /raw-rules/:id`, `GET /api/health`, `GET /api/buildings`, assets, `/guest/:token` (start, stay, answer, check, submit, reply), `/api/guest/:token` (`GET`, `POST /attempts`, `PUT /stay`, `PATCH`, `POST /submit`, `POST /replies`) |
| Front desk | `GET /desk`, `POST /desk/actions`, `GET /desk/links/:token`, `POST /desk/sample-guests`, `GET /buildings/:id`, `POST /arrivals`, `POST /api/arrivals`, `GET /api/desk`, `POST /api/desk/:arrivalId/actions` |
| Manager | `GET /manager`, `GET /manager/quizzes`, `POST /manager/quizzes`, `POST /manager/use` (HTML form only: `buildingId`, `runId`, `requestId`; re-fetches rules and discards the draft if they changed), `POST /manager/remove`, `GET /api/manager`, `GET /api/buildings/:id/quizzes`, `POST /api/buildings/:id/quizzes` |

Responses serialize fields explicitly. Guest routes hide keys, quotes, and weights before submission, and omit rejected candidates, costs, and other guests' counts afterwards. Desk routes never expose keys for unsubmitted attempts. Generation routes omit candidate keys.

## Data model

SQL migrations in `migrations/` run in order against PGlite locally (`data/postgres`, or `DATA_DIR`) and PostgreSQL online.

- **Questions and rules:** `quiz_versions` stores immutable question sets, source hashes, weights, and run metadata. `current_quizzes` holds the live pointer per building. `building_rules` stores stable per-building rule IDs with meaning, section, topics, evidence, applicability, and `retired`. `pulled_questions` tracks taken-out questions so a pulled question stays out for that rule until its sentence in the house rules changes.
- **Guests and desk:** `arrivals` stores bookings, tokens, `is_demo`, and `demo_days` (only seeded samples move with the clock; visitor trials keep fixed dates). `attempts` enforces one open draft per arrival, storing `stay`, optimistic `revision`, picks, `result`, and `submitted_at`. `guest_replies` holds editable `works` or `help` replies per topic while answers stay locked. `desk_actions` tracks sent and closed states (`arranged`, `not_about`, `reopened`), revision, and `last_action`.
- **Runs and guards:** `generation_runs` (`running`, `active`, `failed`, `expired`, `pending` with `draft`), `generation_locks`, `generation_budgets` (per building/day), `hosted_generation_budgets` (UTC day), `trial_days`, `rule_sources` (stored text, hash, `tried_at`, `failed_since`), and `request_results` (idempotency keyed by request ID, role, path, and SHA-256 of canonical body).

## Settings and fixed contract

`src/config.ts` validates `config.json` at startup.

- **In `config.json`:** `buildings` (id, name, desk, contact, `rulesUrl`, `timeZone`, `rulesFile`, `intro`, and `mustAsk`, which must leave at least one free slot under 8), one shared `topics` registry (id, name, drawing, match words, optional "Your stay" wording), sample limits (`demoDailyLimit: 100`, `demoGuestNames`), windows (`arrivalWindowDays: 14`, `soonDays: 2`, `pastDays: 7`, `smallSampleSize: 10`, `flagShare: 0.7`, `rulesMemorySeconds: 30`), AI models and budgets (`claude-opus-5-6`, `typesafe-ai/jev-1.16.0`, `dailyLimit: 3`, `hostedDailyQuizLimit: 10`, `totalTimeoutMs: 240000`, `writerTimeoutMs: 140000`, `judgeTimeoutMs: 6000`, `sourceTimeoutMs: 6000`, `refillTimeoutMs: 90000`, `activationReserveMs: 10000`, `retryBaseMs: 500`, `retryMaxMs: 5000`, `beliefMinGuests: 5`, `beliefMinShare: 0.5`), and PostgreSQL pool limits.
- **Fixed in code on purpose:** `src/quiz-contract.ts` locks `options: 4`, `maxPoints: 4`, `weightRatio: 1.1`, `minQuestions: 5`, `maxQuestions: 8`, and `maxCorrectOptions: 2`; startup rejects overrides. `src/judge-limits.ts` locks measured cutoffs (`wholePage: 0.8`, `wording: 0.6`, `quoted: 0.5`, `beforeArrival: 0.5`), and `writerEffort` stays `medium`.

## Making questions step by step

1. **Reserve:** Acquire the building lock, spend one daily budget slot (failed runs count), and insert a `running` job. Replaying a `requestId` or `Idempotency-Key` with the same role, path, and body returns the first result (including a refused start) without starting a new run; reusing a key for a different request returns 409. API callers to `POST /api/buildings/:id/quizzes` must send `Idempotency-Key` (16 to 128 letters, digits, `-`, or `_`), or the request returns 400. Generation returns immediately and runs in the background via one shared function (`waitUntil` on Vercel, a plain promise locally).
2. **Fetch and context:** Read `rulesUrl` (6s timeout, 128 KB max, UTF-8 Markdown or plain text; redirects and HTML rejected). Load `building_rules` and missed real-guest rules (10+ asked, 70%+ missed; shared belief requires 5+ guests and 50%+ of misses; samples excluded).
3. **Write and code checks:** Stream structured output from Claude covering each building's `mustAsk` topics. Code checks schema, 4 distinct options, 1 or 2 right, `"Pick one"` having 1 right, quotes present on page, numbers in right options matched, and no answer leaked in heading or question.
4. **Independent checks:** Jev checks every option against the full page (0.8), classifies before-arrival action (0.5), and checks headings, questions (0.6), and combined question quotes (0.5). Retests must contradict the old wrong belief (0.8).
5. **Extra round, IDs, and activation:** At most one extra round runs inside the remaining budget minus 10s reserve if under 5 survive, a `mustAsk` topic is missing, or a costly rule or retest fell out. `rule-registry.ts` matches known IDs by deciding words, writer hint on the same sentence, or an edited sentence under the same heading and topic when the old sentence left the page; ambiguous cases get a new ID. `selection.ts` picks 5 to 8 questions protecting `losing-stay`, `lockout`, and `towing`, cheapest to costliest. Pulled questions stay blocked for that rule until its sentence in the house rules changes. The app re-fetches `rulesUrl` to reject mid-run edits, then activates in a short transaction or holds a `pending` draft for **Try again** or **Use them anyway** if a `mustAsk` topic is missing. `run-log.ts` logs one JSON line per step without guest data, rules text, or keys, and the **Questions** page shows the steps in plain words.

Real runs on 29 December with the finished 0.3.0 engine: Harbor Lofts completed 3 of 3 sets in 108 to 120 seconds (30 to 34 cents each); Pine Court completed 3 of 3 in 61 to 68 seconds (18 to 20 cents each). Just before the last 0.3.0 repairs, ten strange pages yielded 6 live sets, 3 held drafts for a missing `mustAsk` topic, and 1 intended refusal on a three-rule page (0.2.0 and 0.3.0 numbers are side by side in [docs/how-it-was-tested.md](docs/how-it-was-tested.md)).

## Failure handling

- **No AI keys:** Returns 503 `recorded_mode`; guests keep the live-checked sets in `fixtures/checked-live.json`.
- **Bad or unreachable `rulesUrl`:** Stops before any AI call; pages show stored rules with their date and warn staff.
- **Transient provider errors:** `provider-call.ts` retries connection errors, timeouts, 408, 429, 5xx, and stream drops with jittered exponential backoff and `Retry-After` only if total budget allows. Refusals, bad keys, and invalid forms fail immediately.
- **Rejected candidates, under 5 rules, mid-run rule change, pulled repeat, expired lock, or timeout:** Unchecked questions never activate. New guests get the active set only while its `rulesHash` matches today's rules; otherwise they read the house rules directly. A guest who has started keeps their set.

## Hosting on Vercel and Neon

Deploy as an **Other** project on Vercel, Node `24.x`, region `iad1`. `vercel.json` runs `npm ci`, builds with `npm run build:hosted` (typecheck, tests, and one `npm run migrate` against `DATABASE_URL_UNPOOLED`), bundles `config.json`, `fixtures/**`, `rules/**`, and `public/**`, sets `maxDuration: 300`, keeps assets inside `api/index.ts` via empty `static/`, and rewrites all paths to `api/index.ts`.

Set environment values in Vercel, never in Git: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DESK_ACCESS_CODE`, `MANAGER_ACCESS_CODE` (distinct, 20+ chars), `ANTHROPIC_API_KEY`, and `AI_GATEWAY_API_KEY` (or Vercel OIDC). Optional `APP_ORIGIN` sets your own domain as the only accepted address; without it, the Vercel system URLs are accepted. Any other `Host` header returns 421. Queries are parameterized and transaction-local, using `attachDatabasePool` and `retryingApplication`. Run `npm run build`, `npm run test:calendar`, and `npm run trust:test` offline.

References: [Vercel Node Functions](https://vercel.com/docs/functions/runtimes/node-js), [vercel.json](https://vercel.com/docs/project-configuration/vercel-json), [pool suspension](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package), [Neon Vercel integration](https://neon.com/docs/guides/vercel-managed-integration), [Claude structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs), [TypeSafe citation recipe](https://docs.typesafe.ai/cookbooks/citation_check/typescript).

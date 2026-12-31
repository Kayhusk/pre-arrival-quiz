# Build notes

This file documents the 0.3.1 architecture, routes, data model, settings, question-writing pipeline, failure handling, and hosting setup.

## Code layout

Each area lives in small single-purpose files.

- **Routing and access:** `request-log.ts` sees every request, and `http.ts` dispatches to `http-api.ts`, `http-home.ts`, `http-guest.ts`, `http-desk.ts`, and `http-manager.ts`. Role checks live in `hosted.ts`, `roles.ts`, and `access.ts`. Entry points are `server.ts` locally and `api/index.ts` on Vercel.
- **Pages and copy:** Views live in `home-views.ts`, `guest-views.ts`, `desk-view.ts`, `manager-view.ts`, `generation-view.ts`, `rules-view.ts`, `door.ts`, and `lost-view.ts`. Copy sits in `text.home.ts`, `text.guest.ts`, `text.desk.ts`, `text.manager.ts`, and `text.shared.ts`.
- **Storage and rules:** `store.ts` coordinates `store-bookings.ts`, `store-attempts.ts`, `store-desk.ts`, `store-manager.ts`, `store-quizzes.ts`, `withdraw.ts`, `idempotency.ts`, and `demo-date.ts`. Pure logic sits in `scoring.ts`, `stay.ts`, `triage.ts`, `desk-rows.ts`, `message.ts`, `evidence.ts`, `topics.ts`, `rule-registry.ts`, `learning.ts`, and `selection.ts`.
- **AI pipeline:** `generation.ts` coordinates `generation-request.ts`, `generation-round.ts`, `generation-checks.ts`, `generation-question.ts`, `generation-store.ts`, `generation-public.ts`, `ai-clients.ts`, `provider-call.ts`, `deadline.ts`, `run-log.ts`, `rule-source.ts`, and `judge-rubrics.ts`.

## Routes and access control

`src/roles.ts` maps every parsed pathname to `public`, `desk`, `manager`, or `unknown` (404). One signed cookie is active per browser (`origin + "/" + role`, Secure, HttpOnly, SameSite=Lax); switching roles replaces it, and `POST /sign-out` clears the cookie in this browser (a copied session cookie remains valid for up to `demoAccess.sessionDays`, 3 days, unless the code changes). API callers may also pass the role code as the HTTP Basic password. Wrong codes pause for 1 second.

`staffPagesNeedCode: false` in `config.json` deliberately opens the demo's desk, manager and rule editor. Guests are made up. Set it to `true` to restore the sign-in: online, a missing, short (under 20 characters), or duplicated code closes that role. With that setting on, local `127.0.0.1` still opens without codes when neither code is configured. Staff writes in the open demo require the exact app Origin, including API requests. `http://localhost:8813` forwards to `127.0.0.1`. API errors return `{ "error", "message" }` with standard statuses (400, 401, 403, 404, 409, 421, 502 to 504).

| Role | Routes |
| --- | --- |
| Public | `GET /`, `POST /try`, `GET /rules/:id`, `GET /raw-rules/:id`, `GET /api/health`, `GET /api/buildings`, assets, `/guest/:token` (start, stay, answer, check, submit, reply), `/api/guest/:token` (`GET`, `POST /attempts`, `PUT /stay`, `PATCH`, `POST /submit`, `POST /replies`) |
| Front desk | `GET /desk`, `POST /desk/actions`, `POST /desk/audience`, `POST /desk/page-checks`, `GET /desk/links/:token`, `POST /desk/sample-guests`, `GET /buildings/:id`, `POST /arrivals`, `POST /api/arrivals`, `GET /api/desk`, `POST /api/desk/:arrivalId/actions` |
| Manager | `GET /manager`, `GET /manager/quizzes`, `POST /manager/quizzes`, `POST /manager/use` (HTML form only: `buildingId`, `runId`, `requestId`; re-fetches rules and discards the draft if they changed), `POST /manager/remove`, `GET /api/manager`, `GET /api/buildings/:id/quizzes`, `POST /api/buildings/:id/quizzes` |

`GET /api/desk` and `GET /api/manager` need `?buildingId=`: `400` without it, `404` for an unknown building. Guest questions carry `pick` (`one` or `several`) and the `instruction` the page shows.

For a desk send, copy `updates.copy.draftId` from the row into `draftId`, alongside its `attemptId`, action revision and `action: "sent"`. The server keeps that draft's rules version and omissions, including for an old tab marked after a newer draft. Missing, unknown or another booking's draft returns 409. A stored draft is never a sent message. Arranged and Nothing to arrange (`not_about`) close only the day task; they never mark a rule update as delivered. Arranged keeps its own rules version for the reminder to check an arrangement again.

Desk rows list `arrival`, `attempt`, `state`, `stay`, `help`, `blank`, `issues`, `unasked`, `unsaid`, `message`, `actions`, `rules`, `quizPaused` and `updates`. Updates list `changes`, `observed`, `baselineHash`, `pageHash`, `copy` (`draftId`, `pageHash`, `kind`), journal metadata in `history`, `arrangementNeedsCheck` and pending `pageChecks` (`id`, `places`). Internal omission lists stay on the server. Page checks are acknowledged by the desk form with its `requestId`; that action never records a send.

Reader choices use `POST /desk/audience` with the rendered review form's `buildingId`, `pageHash`, `changeId`, `revision` and `requestId`. Its `state` is `everybody`, `parking`, `second-car`, `pets`, `visitors`, `unchanged` or `metadata`; Undo prefixes the chosen state with `undo-`. The review revision is required, and a stale choice is refused. `unchanged` skips this edit while keeping the rule's readers. `metadata` also skips later changes to figures alone. An undecided edit is never counted as delivered; a held guest message waits for the desk's decision.

Responses serialize fields explicitly. Guest routes hide keys, quotes, and weights before submission, and omit rejected candidates, costs, and other guests' counts afterwards. Desk routes never expose keys for unsubmitted attempts. Generation routes omit candidate keys.

### API walkthrough (local)

With the app running on `http://127.0.0.1:8813`, paste this end-to-end walkthrough. If codes are turned back on online, add `-u "desk:$DESK_ACCESS_CODE"` to step 1. It uses `curl` and Node 24 only:

```sh
BASE=http://127.0.0.1:8813
DAY=$(node -e "console.log(new Date(Date.now()+86400000).toISOString().slice(0,10))")
KEY="api-demo-$(date +%s)-0001"

# 1. Book a guest (requires Idempotency-Key: 16 to 128 letters, digits, - or _)
TOKEN=$(curl -fsS -X POST "$BASE/api/arrivals" \
  -H "Origin: $BASE" \
  -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $KEY" \
  -d "{\"buildingId\":\"harbor-lofts\",\"guestName\":\"Sam Rivera\",\"arrivalDate\":\"$DAY\"}" \
  | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.token)")

# 2. Start the attempt and read the first question ID (keys stay hidden until submit)
START=$(curl -fsS -X POST "$BASE/api/guest/$TOKEN/attempts" \
  -H 'Content-Type: application/json' -d '{}')
ATTEMPT=$(printf '%s' "$START" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.attempt.id)")
QID=$(printf '%s' "$START" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.quiz.questions[0].id)")

# 3. Save "Your stay" (revision 0 -> 1)
curl -fsS -X PUT "$BASE/api/guest/$TOKEN/attempts/$ATTEMPT/stay" \
  -H 'Content-Type: application/json' \
  -d '{"revision":0,"stay":{"parking":"yes","pets":"no","check-in":"no","visitors":"no"}}' > /dev/null

# 4. Save an answer (revision 1 -> 2)
curl -fsS -X PATCH "$BASE/api/guest/$TOKEN/attempts/$ATTEMPT" \
  -H 'Content-Type: application/json' \
  -d "{\"revision\":1,\"answers\":{\"$QID\":{\"optionIds\":[\"a\"],\"unsure\":false}}}" > /dev/null

# 5. Submit (revision 2 -> 3) and read the result with score and quotes
curl -fsS -X POST "$BASE/api/guest/$TOKEN/attempts/$ATTEMPT/submit" \
  -H 'Content-Type: application/json' \
  -d '{"revision":2,"confirmUnanswered":true}' > /dev/null
curl -fsS "$BASE/api/guest/$TOKEN" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log({score:d.attempt.result.finalScore, submittedAt:d.attempt.submittedAt, quotesShown:d.quiz.questions[0].quotes.length})"
```

## Data model

SQL migrations in `migrations/` run in order against PGlite locally (`data/postgres`, or `DATA_DIR`) and PostgreSQL online.

- **Questions and rules:** `quiz_versions` stores immutable question sets, source hashes, weights, and run metadata. `current_quizzes` holds the live pointer per building. `building_rules` stores stable per-building rule IDs with meaning, section, topics, evidence, applicability, and `retired`. `pulled_questions` tracks taken-out questions so a pulled question stays out for that rule until its sentence in the house rules changes.
- **Saved rule pages:** `rule_edits` retains the original page and every save, Undo and restore. `rule_documents` points to the current version. The editor locks that pointer and checks the form's version before writing. Each save immediately records both pages for desk comparisons; no guest history is rewritten. The current source is an indexed read; older versions are paged using `rulesEditor.historyPageSize`. Rule fields and whole pages use the configured byte limits. Database failures surface as failures rather than falling back to the original file.
- **Guests and desk:** `arrivals` stores bookings, tokens, `is_demo`, and `demo_days` (only seeded samples move with the clock; visitor trials keep fixed dates). `attempts` enforces one open draft per arrival, storing `stay`, optimistic `revision`, picks, `result`, and `submitted_at`. `guest_replies` holds editable `works` or `help` replies per topic while answers stay locked. `desk_actions` tracks sent and closed states (`arranged`, `not_about`, `reopened`), revision, and `last_action`.
- **Runs and guards:** `generation_runs` (`running`, `active`, `failed`, `expired`, `pending` with `draft`), `generation_locks`, `generation_budgets` (per building/day), `hosted_generation_budgets` (UTC day), `trial_days`, `rule_sources` (stored text, hash, `tried_at`, `failed_since`), and `request_results` (idempotency keyed by request ID, role, path, and SHA-256 of canonical body).

## Settings and fixed contract

`src/config.ts` validates `config.json` at startup.

- **In `config.json`:** `buildings` (id, name, desk, contact, `rulesUrl`, `timeZone`, `rulesFile`, `intro`, and `mustAsk`, which must leave at least one free slot under 8), one shared `topics` registry (id, name, drawing, match words, optional "Your stay" wording), sample limits (`demoDailyLimit: 100`, `demoGuestNames`), windows (`arrivalWindowDays: 14`, `soonDays: 2`, `pastDays: 7`, `smallSampleSize: 10`, `flagShare: 0.7`, `rulesMemorySeconds: 30`), AI models and budgets (`claude-opus-5-6`, `typesafe-ai/jev-1.16.0`, `dailyLimit: 20`, `hostedDailyQuizLimit: 20`, `totalTimeoutMs: 240000`, `writerTimeoutMs: 140000`, `judgeTimeoutMs: 6000`, `sourceTimeoutMs: 6000`, `refillTimeoutMs: 90000`, `activationReserveMs: 10000`, `retryBaseMs: 500`, `retryMaxMs: 5000`, `beliefMinGuests: 5`, `beliefMinShare: 0.5`), and PostgreSQL pool limits.
- **Fixed in code on purpose:** `src/quiz-contract.ts` locks `options: 4`, `maxPoints: 4`, `weightRatio: 1.1`, `minQuestions: 5`, `maxQuestions: 8`, and `maxCorrectOptions: 2`; startup rejects overrides. `src/judge-limits.ts` locks measured cutoffs (`wholePage: 0.8`, `wording: 0.6`, `quoted: 0.5`, `beforeArrival: 0.5`), and `writerEffort` stays `medium`.

To add a building, add one entry under `buildings` and its rules page as a file in `rules/` (`rulesFile`); `rulesUrl` is the address the live app reads. To change a rule, use Manager > House rules. Until its first online save, editing its bundled file also works locally. Neither needs code, and the tests stay green: a saved set whose page has changed is not used, and guests read the house rules until there are new questions.

## Making questions step by step

1. **Reserve and idempotency:** Acquire the building lock, spend one daily budget slot (failed runs count), and insert a `running` job. Replaying a `requestId` or `Idempotency-Key` with the same role, path, and body returns the first result (including a refused start); reusing a key for a different request returns `409`. `POST /api/buildings/:id/quizzes` requires `Idempotency-Key` (16 to 128 letters, digits, `-`, or `_`), else `400`.
2. **Run in background:** Return immediately (`202` on API) and execute via one shared job function (`waitUntil` on Vercel, a plain promise locally).
3. **Fetch rules and context:** Fetch `rulesUrl` (6s timeout, 128 KB max, UTF-8 Markdown or plain text; redirects and HTML rejected). Load `building_rules` and missed real-guest rules (10+ asked, 70%+ missed; shared belief requires 5+ guests and 50%+ of misses; samples excluded).
4. **Write and code checks:** Stream structured output from Claude covering `mustAsk` topics. Code rejects bad shape, duplicate options, wrong right-answer count (1 or 2; `"Pick one"` must have 1), missing page quotes, unmatched numbers in right options, and answer leaks in headings or questions.
5. **Independent Jev checks:** Jev checks each option against the full page (`0.8`), classifies before-arrival action (`0.5`), and checks headings and questions (`0.6`) plus combined question quotes (`0.5`). Retests must contradict the prior wrong belief (`0.8`).
6. **Extra round:** Runs at most once inside remaining budget minus 10s reserve if fewer than 5 survive, a `mustAsk` topic is missing, or a costly rule or retest fell out.
7. **Rule IDs and selection:** `rule-registry.ts` keeps known IDs by deciding words, writer hint on the same sentence, or an edited sentence under the same heading and topic when the old sentence left the page (ambiguous cases get a new ID). `selection.ts` picks 5 to 8 questions protecting `losing-stay`, `lockout`, and `towing`, cheapest to costliest. Pulled questions stay blocked for that rule until its sentence changes.
8. **Re-fetch and activate:** Re-fetch `rulesUrl` to reject mid-run edits. In a short transaction, either activate the new quiz or hold a `pending` draft for **Try again** or **Use them anyway** (`POST /manager/use`) if a `mustAsk` topic is missing.
9. **Logs:** `run-log.ts` writes one JSON line per step (no guest data, rules text, or keys), and **Questions** shows those steps in plain words. A request answered with an error gets one line too, from `request-log.ts`: which page and what the visitor got, with the app's error code, or the kind of error and the place in the code, where there is one. So does a rules page that can't be read, and a guest who can't start because the questions are paused. These lines never hold a guest link, a name, an answer, or the text of an error. Vercel keeps its own request log with full addresses for a short time. Missing pages, visits without a sign-in, a booking form with something left out, and a day whose sample stays are used up write nothing.

29 December runs with the finished 0.3.0 engine: Harbor Lofts 3 of 3 sets (108 to 120 seconds, 30 to 34 cents); Pine Court 3 of 3 (61 to 68 seconds, 18 to 20 cents). Just before the last 0.3.0 repairs, ten strange pages yielded 6 live sets, 3 held drafts for missing `mustAsk`, and 1 intended refusal on a three-rule page ([0.2.0 and 0.3.0 runs side by side](docs/how-it-was-tested.md)).

## Failure handling

| Failure | What happens |
| --- | --- |
| Missing AI keys | Returns `503` (`recorded_mode`); guests keep the two saved 0.3.0 sets in `fixtures/checked-live.json` (the 0.2.0 sets stay in `fixtures/recorded-live-0.2.0.json` for the tests). |
| Bad or unreachable `rulesUrl` | Stops before any AI call; pages show stored rules with their read date and warn staff. |
| Transient provider error (timeout, `408`, `429`, `5xx`, stream drop) | `provider-call.ts` retries with jittered exponential backoff and `Retry-After` if budget remains. |
| Non-transient error (refusal, bad key, invalid form) | Fails immediately with no retry. |
| Under 5 surviving rules or missing `mustAsk` | Under 5 fails with no activation; missing `mustAsk` holds a `pending` draft for **Try again** or **Use them anyway**. |
| Mid-run rules edit or `rulesHash` mismatch | The run ends without activating. New guests get the house rules page instead of old questions; a guest who has started keeps their set. |
| Rules page changed or unreadable, manager's list | **Missed rules** stays. Only answers about a sentence that changed are left out, and the page says how many. |
| Pulled question repeated | The question is dropped and the run goes on with the others. **Use them anyway** on a waiting set that still holds it returns `409`. |
| Expired lock or timeout | Run stops without activating; the lock clears after its grace window so a new run can start. |

## Hosting on Vercel and Neon

Deploy as an **Other** project on Vercel, Node `24.x`, region `iad1`. `vercel.json` runs `npm ci`, builds with `npm run build:hosted` (typecheck, tests, and one `npm run migrate` against `DATABASE_URL_UNPOOLED`), bundles `config.json`, `fixtures/**`, `rules/**`, and `public/**`, sets `maxDuration: 300`, keeps the assets inside `api/index.ts`, and rewrites all other paths to it. Only the film stands in `static/`: Vercel sends it itself, because a plain function response is limited to 4.5 MB.

Set environment values in Vercel, never in Git: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DESK_ACCESS_CODE`, `MANAGER_ACCESS_CODE` (distinct, 20+ chars), `ANTHROPIC_API_KEY`, and `AI_GATEWAY_API_KEY` (or Vercel OIDC). Optional `APP_ORIGIN` sets your own domain as the only accepted address; without it, the Vercel system URLs are accepted. Any other `Host` header returns 421. Queries are parameterized and transaction-local, using `attachDatabasePool` and `retryingApplication`. Run `npm run build`, `npm run test:calendar`, and `npm run trust:test` offline. `npm run build` also checks the code format; `npm run format` repairs it.

References: [Vercel Node Functions](https://vercel.com/docs/functions/runtimes/node-js), [vercel.json](https://vercel.com/docs/project-configuration/vercel-json), [pool suspension](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package), [Neon Vercel integration](https://neon.com/docs/guides/vercel-managed-integration), [Claude structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs), [TypeSafe citation recipe](https://docs.typesafe.ai/cookbooks/citation_check/typescript).

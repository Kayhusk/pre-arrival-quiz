# Before arrival: recorded quiz PoC

A guest answers a short house-rules quiz before travelling. The front desk sees what needs arranging before arrival, with a ready message to copy. Other misunderstandings stay visible as information. The score is recorded; it never blocks a booking or check-in.

This step runs with recorded, source-checked questions for Harbor Lofts and Pine Court Residences. It makes no AI calls and needs no keys. Use made-up names only.

## HOW TO RUN

Use Node 24 and run these commands from this repository:

```sh
npm ci
npm run build
npm start
```

Open http://127.0.0.1:8813. Choose a building, enter a made-up name and arrival date, and take its quiz. Open Front desk or Manager from the building page. The app saves to `data/postgres` using PGlite. Stop with Ctrl-C and restart to retain bookings, picks and results. One local process owns that directory. To start an empty demo without deleting existing evidence, set `PENTICE_DATA_DIR` to a new directory when starting.

`npm run build` runs the type check and all behavioral tests. There is no client compilation or framework. Forms work without JavaScript; the optional script only clears conflicting checkboxes and copies messages. Settings, rule text, fonts and illustrations are local files.

### Hosted candidate

Deploy this repository as an **Other** project on Vercel, Node **24.x**, region **iad1**. `vercel.json` supplies `npm ci`, build command `npm run build:hosted`, the `api/index.ts` Node Function and an all-path rewrite. No start command or long-running server is used online. The empty `static/` output directory leaves asset handling inside the protected function. Runtime config, fixtures, rules and public files are explicitly included in the function bundle. Local `npm start` remains a separate server entry.

Connect the Neon integration without a connection-name prefix. Configure environment values through the project, never in Git:

| Name | Use |
| --- | --- |
| `DATABASE_URL` | App queries through the pooled address |
| `DATABASE_URL_UNPOOLED` | Direct address for the numbered migration command |
| `APP_ORIGIN` | Exact public HTTPS origin, without a trailing slash; used by form-origin checks and copied links |
| `DEMO_ACCESS_CODE` | Shared demo password, chosen by the owner |
| `NODEJS_HELPERS` | Set to `0`, preserving native Node request/body handling |

The browser asks for a name and password. Any nonempty name works; the password is the shared access code. All pages, assets and APIs pass through this gate. A missing code, origin or database leaves the hosted entry closed with 503. There are no separate staff identities in this PoC: everyone with this code can see the guest answers and staff pages.

`npm run build:hosted` runs the checks, then **one explicit `npm run migrate` command during the build** against `DATABASE_URL_UNPOOLED`. Functions never apply migrations on startup. Migration checksums prevent silently changing already-applied SQL. The app uses parameterized unnamed queries, transaction-local clients, no session settings and no temporary tables. Vercel's `attachDatabasePool` manages idle connections at suspension.

For a disposable PostgreSQL database, set both environment URLs, run `npm run migrate`, then `npm run test:postgres`. This writes synthetic bookings and retains them as evidence. **Not yet run against a hosted PostgreSQL.** The Vercel build, routing, included-file layout, browser access prompt and deployed Neon connection still need a hosted smoke test. Locally, the same hosted handler is tested over HTTP with a PGlite store, including rejected writes without a code.

Current official docs checked: [Node Functions and TypeScript](https://vercel.com/docs/functions/runtimes/node-js), [native helpers](https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration), [configuration, regions and included files](https://vercel.com/docs/project-configuration/vercel-json), [pool suspension](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package), [Neon integration variables](https://neon.com/docs/guides/vercel-managed-integration).

## ASSUMPTIONS

- Exactly four checkbox options, with one or two right. No hint reveals their number. “I'm not sure” is a separate flag and overrides picks server-side. An unanswered question is different and is confirmed before sending.
- One locked try per guest link. Reopening resumes saved picks before submission and shows the stored result afterwards. Repeated submission returns the saved result. Conflicting draft edits return 409 instead of overwriting newer picks.
- With two right options, the score is `4 × max(0, selectedRight / 2 − selectedWrong / 2)`. With one right option, only that option selected earns 4. Unsure and open earn 0. Selecting everything earns 0. This wrong-pick penalty extends the brief's partial-credit formula so ticking every box earns nothing.
- The final score is the weighted average, weights `1, 1.1, 1.21, …`. Example: points 4 and 2 have weighted sum 6.2 and weight sum 2.1, yielding `62/21 = 2.95238095`. Later questions weigh more, so their order is part of the frozen quiz version.
- Candidate selection first covers the configured required topics present among checked candidates: parking, noise, check-in and deposits. It then chooses costly rules before extras. The authored order of selected questions is preserved. Recorded metadata is manually checked; live metadata validation comes with generation.
- Before-arrival needs belong to a rule, never an inference about an individual guest. The guest result shows every such rule, including ones they knew. The desk asks about a missed action only; other mistakes remain information. Copying is separate from marking a message sent, and sent is separate from settled.
- Manager categories are mutually exclusive: unsure, open, picked something wrong, or missed only a right option. `didntKnow` counts each affected guest once. Rules are ordered by affected guest count, then exposure count. New quiz versions roll up by stable rule ID. Small samples are labelled.
- Buildings use `America/New_York` for arrival dates in this synthetic demo; the source did not specify a location. This is editable per building. Bookings and guest links are made up rather than imported from a hotel system.

## Data flow and model

`rules/*.md` and `fixtures/recorded.json` → exact-quote and shape checks → candidate selection → immutable quiz version → guest answers → deterministic score → desk issues and manager totals.

`config.json` is checked at startup. It holds buildings, display metadata, scoring and selection settings, limits and pool settings. A quiz saves its rule text/hash, questions, per-option evidence, context, answer key, weights and quiz-only settings. Host, port and changing page words do not define a new quiz. `recordedRevision` advances the active recorded version without changing already-started attempts. The `QuizProvider` interface is the generation seam; only checked versions enter storage.

Numbered SQL lives in `migrations/`. `quiz_versions` stores frozen definitions; `current_quizzes` selects the version for new starts. `arrivals` holds a synthetic name, date, building and capability link. `attempts` holds saved picks, revision, timestamps and the one submitted score. `desk_actions` holds sent and settled independently for that arrival/attempt. Submission stores answers, score and lock timestamp in one database update. Start locks the arrival to prevent concurrent duplicate tries. Every driver query is parameterized where data enters SQL.

The guest URL is a bearer capability: anyone with it and the hosted access code can read that guest's answers. Before submission the guest API omits the key, quotes and weights. Staff can read submitted picks and score. No guest/customer data, credentials or logs are sent to an AI in this step. Retention and individual staff authorization are not implemented; this is for synthetic test data only.

## REST API

JSON errors have `error` and `message`. Revision conflicts and locked edits return 409, bad input 400, unknown links 404. Hosted requests also need HTTP Basic access. HTML forms use the same store and scoring.

| Method and path | Body or result |
| --- | --- |
| `GET /api/health`, `GET /api/buildings` | Database check; configured building choices |
| `POST /api/arrivals` | `{ "buildingId":"harbor-lofts", "guestName":"Demo", "arrivalDate":"2026-12-30" }` → token and guestUrl |
| `GET /api/guest/:token` | Booking, saved attempt and quiz; key hidden until sent |
| `POST /api/guest/:token/attempts` | `{}` → the existing or first attempt |
| `PATCH /api/guest/:token/attempts/:id` | `{ "revision":0, "answers":{ "gym":{ "optionIds":["c"], "unsure":false } } }` → saved revision |
| `POST /api/guest/:token/attempts/:id/submit` | `{ "revision":1, "confirmUnanswered":true }` → stored result |
| `GET /api/desk?buildingId=harbor-lofts` | Actionable and informational issues, evidence, message, sent and settled |
| `POST /api/desk/:arrivalId/actions` | `{ "attemptId":"...", "action":"sent", "initials":"" }`; action is sent, settled or undo |
| `GET /api/manager?buildingId=harbor-lofts` | Arrivals completed and per-rule exposure/misunderstanding counts |

Example first request, without keys on the local app:

```sh
curl -H 'Content-Type: application/json' --data '{"buildingId":"harbor-lofts","guestName":"Demo","arrivalDate":"2026-12-30"}' http://127.0.0.1:8813/api/arrivals
```

Use the returned token in the paths above, and the returned revision on each save. IDs in this document are examples, not customer data.

## Five decisions

1. Server-rendered forms and Node's HTTP server keep the full flow usable without JavaScript.
2. PGlite makes local startup account-free; the same database interface accepts pooled PostgreSQL online.
3. A frozen quiz owns its key, source evidence, order, weights and settings so old results remain reproducible.
4. One locked try, compare-and-swap drafts and idempotent submission prevent duplicate or overwritten results.
5. Every option carries evidence; one shared selector supplies the guest, desk and ready message.

## NOT BUILT

Live rule fetching, Claude generation, Jev judging, trust measurements, refill/fallback behavior, AI cost accounting and durable generation limits come next. There is no live quiz cost to report: this step makes zero model calls. It does not claim the recorded checks are a Jev trust test.

A third unknown building needs checked questions: configuration and a rules page alone do not yet generate them. That no-code third-building proof remains for the live-generation step. The provider and selection seams are in place.

Manager learning, explicit new-quiz and question-withdrawal controls, and the “This is about me” action checkbox are later steps. Wrong or often-missed answers never change the key automatically. A stale source cannot yet be fetched or detected online.

The app sends no messages itself. Individual staff accounts, customer-system integration, multilingual content, retention/deletion policy and automatic question replacement are not implemented. The shared code protects a synthetic demo, not a production hotel system. There is no second try.

## AI LOG

[BUILD-NOTES.md](BUILD-NOTES.md) records the implementation questions, mistakes and corrections in first person. It includes the initial score penalty, predictable answer positions, implausible distractors, form-origin failure, missing quote context, incorrect manager classification and inconsistent evidence selection. The original supplied rule pages are retained without edits. AI-assisted code and review did not make a live model request from this application.

## TIME SPENT

Work began at 02:35 COT on 29 Dec 2026. This is elapsed development time. Commit timestamps record the increments. No paid model/API usage was performed by this app in step 1.

# Before arrival: house-rules quiz

A guest answers a short house-rules quiz before travelling. The front desk sees what needs arranging before arrival, with a ready message to copy. Other misunderstandings stay visible as information. The score is recorded; it never blocks a booking or check-in.

Without keys the app uses recorded, source-checked questions for Harbor Lofts and Pine Court Residences. With both AI services configured, staff can make a quiz from the rules address. Code and Jev check every option before activation. Use made-up names only. The new SDK path has been tested with recorded transport responses and stand-ins; its real live run and recorded fixture replacement are still pending.

## HOW TO RUN

Choose the way you want to try it:

- No keys: run locally with the checked recordings. Guests, scores and staff pages work; making a new quiz is off.
- Both AI services: provide `ANTHROPIC_API_KEY` for Claude and `AI_GATEWAY_API_KEY` for Jev through the environment, then press Make a new quiz on Manager. One key alone is insufficient: the page names the missing service and keeps the checked recordings.
- Hosted: use the supplied test link. Its owner connects Neon and the AI services; Vercel OIDC can replace the gateway key. The settings file selects open testing or the shared access code. No local account or key is needed to try that version.

Use Node 24 and run these commands from this repository:

```sh
npm ci
npm run build
npm start
```

Open http://127.0.0.1:8813. Choose a building, enter a made-up name and arrival date, and take its quiz. Open Front desk or Manager from the building page. The app saves to `data/postgres` using PGlite. Stop with Ctrl-C and restart to retain bookings, picks and results. One local process owns that directory. To start an empty demo without deleting existing evidence, set `DATA_DIR` to a new directory when starting.

`npm run build` runs the type check and all behavioral tests. There is no client compilation or framework. Forms work without JavaScript; the optional script marks retained picks as not counting while unsure and copies messages. Settings, rule text, fonts and illustrations are local files.

With the app running, `npm run seed:demo` adds nine made-up guests across both buildings, with unfinished, all-right, informational, to-contact, sent and settled examples. Repeating it on the same day skips existing examples and preserves staff actions. It uses each guest's actual frozen quiz from the staff API and selects example mistakes by subject, so it also works after live generation. It shares HOST and PORT with the server. For a protected hosted demo, pass its HTTPS origin after `--` and provide `DEMO_ACCESS_CODE` through the environment. Open mode needs no code. A failed partial setup leaves written examples available for inspection; it does not erase other bookings.

### Hosted candidate

Deploy this repository as an **Other** project on Vercel, Node **24.x**, region **iad1**. `vercel.json` supplies `npm ci`, build command `npm run build:hosted`, the `api/index.ts` Node Function and an all-path rewrite. No start command or long-running server is used online. The empty `static/` output directory leaves asset handling inside the protected function. Runtime config, fixtures, rules and public files are explicitly included in the function bundle. Local `npm start` remains a separate server entry.

Connect the Neon integration without a connection-name prefix. Configure environment values through the project, never in Git:

| Name | Use |
| --- | --- |
| `DATABASE_URL` | App queries through the pooled address |
| `DATABASE_URL_UNPOOLED` | Direct address for the numbered migration command |
| `DEMO_ACCESS_CODE` | Shared demo password, chosen by the owner |
| `APP_ORIGIN` | Optional exact HTTPS origin override for a custom host, without a trailing slash |

No origin needs typing for a normal preview. The function accepts exactly the hosts supplied by `VERCEL_URL`, `VERCEL_BRANCH_URL` and `VERCEL_PROJECT_PRODUCTION_URL`, and uses the host the visitor requested for forms and copied links. An arbitrary Host header is rejected. `NODEJS_HELPERS` is unnecessary: the app reads the native stream without accessing Vercel's lazy body helper. The tests exercise that combination.

`hostedAccess` in config.json selects `code` or `open`. With `code`, the browser asks for a name and password; any nonempty name works and the password is the shared access code. All pages, assets and APIs pass through this gate. A missing code answers 401 without loading the database. A missing origin or database leaves the hosted entry closed with 503; an unrecognized host gets 421. There are no separate staff identities: everyone admitted can see guest answers and staff pages.

Only a reviewed settings-file change selects `open`; environment values cannot open the app. In that mode pages, files and APIs need no code, including writes, so use made-up guests only. Origin checks, host checks and body limits still apply. Responses carry `X-Robots-Tag: noindex, nofollow, noarchive` and robots.txt disallows all crawling; these are crawler requests, not access controls. An explicit positive `hostedDailyQuizLimit` is required: the hosted service reserves its shared budget durably before any call, failed attempts included. The configured limit is 10 attempts across all houses per UTC day, in both open and code modes.

`npm run build:hosted` runs the checks, then **one explicit `npm run migrate` command during the build** against `DATABASE_URL_UNPOOLED`. Functions never apply migrations on startup. Migration checksums prevent silently changing already-applied SQL. The app uses parameterized unnamed queries, transaction-local clients, no session settings and no temporary tables. Vercel's `attachDatabasePool` manages idle connections at suspension.

For a disposable PostgreSQL database, set both environment URLs, run `npm run migrate`, then `npm run test:postgres`. This writes synthetic bookings and retains them as evidence. **Not yet run against a hosted PostgreSQL.** The Vercel build, routing, included-file layout, browser access prompt and deployed Neon connection still need a hosted smoke test. Locally, the same hosted handler is tested over HTTP with a PGlite store, including rejected writes without a code.

Current official docs checked: [Node Functions and TypeScript](https://vercel.com/docs/functions/runtimes/node-js), [native helpers](https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration), [configuration, regions and included files](https://vercel.com/docs/project-configuration/vercel-json), [system URLs](https://vercel.com/docs/environment-variables/system-environment-variables), [pool suspension](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package), [Neon integration variables](https://neon.com/docs/guides/vercel-managed-integration).

## ASSUMPTIONS

- Exactly four checkbox options, with one or two right. No hint reveals their number. “I'm not sure” is a separate flag and overrides picks server-side while retaining them for resuming or changing your mind. An unanswered question is different and is confirmed before sending.
- One locked try per guest link. Reopening resumes saved picks before submission and shows the stored result afterwards. Repeated submission returns the saved result. Conflicting draft edits return 409 instead of overwriting newer picks.
- With two right options, the score is `4 × max(0, selectedRight / 2 − selectedWrong / 2)`. With one right option, only that option selected earns 4. Unsure and open earn 0. Selecting everything earns 0. This wrong-pick penalty extends the brief's partial-credit formula so ticking every box earns nothing.
- The final score is the weighted average, weights `1, 1.1, 1.21, …`. Example: points 4 and 2 have weighted sum 6.2 and weight sum 2.1, yielding `62/21 = 2.95238095`. Later questions weigh more, so their order is part of the frozen quiz version.
- Candidate selection covers parking, noise, check-in and deposits when the page contains them, then costly rules before extras. Live questions run from lower cost to higher cost, so the costliest carry the largest frozen weights. At least one question has two right options when the checked candidates allow it. Legacy recorded fixtures retain their checked authored order.
- Before-arrival needs belong to a rule, never an inference about an individual guest. The guest result shows every such rule, including ones they knew. The desk asks about a missed action only; other mistakes remain information. Copying is separate from marking a message sent, and sent is separate from settled.
- Manager categories are mutually exclusive: unsure, open, picked something wrong, or missed only a right option. `didntKnow` counts each affected guest once. Rules are ordered by affected guest count, then by how many picked something wrong, then by the question's weight. New quiz versions roll up by stable rule ID. Small samples are labelled.
- Buildings use `America/New_York` for arrival dates in this synthetic demo; the source did not specify a location. This is editable per building. Bookings and guest links are made up rather than imported from a hotel system.
- Arrival dates must be today or within the configured arrival window, in building time. Names lose invisible control and direction characters before validation. Two made-up bookings with the same name/date can still look alike; a real hotel integration would supply its booking number.

## Data flow and model

`rulesUrl` → bounded Markdown fetch → structured Claude candidates → code checks → Jev option and action checks → selection → immutable quiz → guest answers → deterministic score → desk issues and manager totals. Without keys, checked recordings enter at the immutable-quiz stage.

`config.json` is checked at startup. It holds buildings, display metadata, scoring and selection settings, limits and pool settings. A quiz saves its rule text/hash, questions, per-option evidence, context, answer key, weights and quiz-only settings. Host, port and changing page words do not define a new quiz. `recordedRevision` advances the active recorded version without changing already-started attempts. The `QuizProvider` interface is the generation seam; only checked versions enter storage.

Numbered SQL lives in `migrations/`. `quiz_versions` stores frozen definitions; `current_quizzes` selects the version for new starts. `arrivals` holds a synthetic name, date, building and capability link. `attempts` holds saved picks, revision, timestamps and the one submitted score. `desk_actions` holds sent and settled independently for that arrival/attempt. Submission stores answers, score and lock timestamp in one database update. Start locks the arrival to prevent concurrent duplicate tries. Every driver query is parameterized where data enters SQL.

Every desk action also carries the row revision it saw. A colleague's newer state produces 409; Undo removes only the last transition, preserving sent when settled is undone.

Every checked quiz is bound to its complete source hash. A changed source pauses new starts in that building until a matching quiz is checked. Other buildings remain available and existing attempts keep their version. An unreachable rules address keeps the latest stored text with its date and a staff warning; a checked quiz is usable only if it matches that text. Making a new quiz while the address fails stops before any paid call. A successful generation fetches the page again before activation and refuses a changed or unreachable page.

Implementation choices: server-rendered forms keep the flow usable without JavaScript; PGlite makes local startup account-free; the database interface supports pooled PostgreSQL; immutable snapshots make scores reproducible; one evidence selector serves the guest, desk and ready message.

The guest URL is a bearer capability: anyone with it and the hosted access code can read that guest's answers. Before submission the guest API omits the key, quotes and weights. Staff can read submitted picks and score. No guest/customer data, credentials or logs are sent to an AI in this step. Retention and individual staff authorization are not implemented; this is for synthetic test data only.

## REST API

JSON errors have `error` and `message`. Revision conflicts and locked edits return 409, bad input 400, unknown links 404. Hosted requests also need HTTP Basic access. HTML forms use the same store and scoring.

| Method and path | Body or result |
| --- | --- |
| `GET /api/health`, `GET /api/buildings` | Database check; configured building choices |
| `POST /api/arrivals` | `{ "buildingId":"harbor-lofts", "guestName":"Demo", "arrivalDate":"YYYY-MM-DD" }` with a date from today through the booking window → token and guestUrl |
| `GET /api/guest/:token` | Booking, saved attempt and quiz; key hidden until sent |
| `POST /api/guest/:token/attempts` | `{}` → the existing or first attempt |
| `PATCH /api/guest/:token/attempts/:id` | `{ "revision":0, "answers":{ "gym":{ "optionIds":["c"], "unsure":false } } }` → saved revision |
| `POST /api/guest/:token/attempts/:id/submit` | `{ "revision":1, "confirmUnanswered":true }` → stored result |
| `GET /api/desk?buildingId=harbor-lofts` | Actionable and informational issues, evidence, message, sent and settled |
| `POST /api/desk/:arrivalId/actions` | `{ "attemptId":"...", "revision":0, "action":"sent", "initials":"" }`; action is sent, settled or undo; use null attemptId before answers are submitted |
| `GET /api/manager?buildingId=harbor-lofts` | Arrivals completed and per-rule exposure/misunderstanding counts |

Example first request, without keys on the local app. Replace `YYYY-MM-DD` with today's date in the building's time zone:

```sh
curl -H 'Content-Type: application/json' --data '{"buildingId":"harbor-lofts","guestName":"Demo","arrivalDate":"YYYY-MM-DD"}' http://127.0.0.1:8813/api/arrivals
```

Use the returned token in the paths above, and the returned revision on each save. IDs in this document are examples, not customer data.

## Five decisions

1. An unsupported generated question is rejected, never sent to a guest. One refill asks for missing questions plus three and names covered rules; failure keeps a matching checked version or pauses new starts.
2. “Passed” blocks nothing: the front desk sees rule-level issues and a ready message, with picks and stored score available to open; the manager sees grouped counts.
3. There is one locked try and no retake; reopening shows the same saved attempt and sending again never adds another result.
4. The rules text, questions, options, key, order, weights, quiz settings and submitted answers/results never change in place; updates create a new version for new starts.
5. Staff check a most-missed question against its rule first, then clarify the rule or booking message if fair; they never infer a new truth or automatically replace the question from guest mistakes.

## NOT BUILT

Real end-to-end generation with this SDK implementation, replacing both demo fixtures with its checked outputs, and the hosted database/function smoke test are pending. Tests use stand-ins and saved responses, never paid calls. `npm run trust:test` replays the original labelled Jev trial; `-- --live` runs a new paid measurement for the environment owner.

A new building is configured with its rules address and display metadata. The separate blind third-building proof remains pending; no claim of that result is made here.

Manager learning, question withdrawal and the “This is about me” action checkbox are later steps. Wrong or often-missed answers never change the key automatically.

The app sends no messages itself. Individual staff accounts, customer-system integration, multilingual content, retention/deletion policy and automatic question replacement are not implemented. The shared code protects a synthetic demo, not a production hotel system. There is no second try.

## AI LOG

AI agents wrote the code and played the test readers. I set the goal, decided the rules below and changed course where they were wrong.

[BUILD-NOTES.md](BUILD-NOTES.md) records the implementation questions, mistakes and corrections. The original supplied rule pages are retained without edits. The new application SDK path has made no live model request yet; the saved trial evidence is labelled separately.

## TIME SPENT

Recorded-quiz implementation, integration and repairs: about 91 minutes elapsed on 29 Dec 2026, from 02:35 to 04:06 COT. This is elapsed development time, not a measurement of manual typing time. The application made zero paid model/API calls in that increment. Live-generation development is tracked separately until its live checks finish.

## Making a quiz

The manager's page has Make a new quiz when both AI services are configured. POST `{}` to `/api/buildings/:id/quizzes` uses the same path; GET returns the latest durable job. `rulesUrl` in config.json is an owner-configured HTTP(S) Markdown or plain-text address. Local defaults serve raw rules at `/raw-rules/:id`; `/rules/:id` remains a readable guest page. Redirects, HTML, empty pages, invalid UTF-8 and oversized responses are rejected.

Configure `ANTHROPIC_API_KEY` and `AI_GATEWAY_API_KEY` only in the environment. On Vercel, a fresh OIDC token can replace the gateway key; it is checked before the writer starts. The official Anthropic SDK uses structured output, one initial call and at most one refill, with automatic retries off. The official TypeSafe SDK follows the citation-check recipe against the whole page, using the wanted relation's probability, then classifies the rule into seven kinds for before-arrival handling.

All model names, prices and limits are in config.json. The total generation deadline is 240 seconds, with individual source/writer/checker time limits. A database lease rejects concurrent presses with 409 and expires after the deadline plus a cushion. Each building has a durable daily attempt limit, including failed attempts. Network calls are outside database transactions. Activation checks lease ownership and never edits a frozen quiz. The version saves rules, settings, models, tokens, reported or estimated costs, option verdicts and rejected candidates. Missing provider costs are explicitly unknown. Prices are estimates from the linked source in settings.

The manager keeps the same rule together across versions by matching the complete source sentences that support right answers, strongest overlap first, then a previously used writer name. An earlier rule is assigned at most once per quiz. A genuinely unmatched rule starts a new line; no extra AI call or unverified semantic merge is used. The request's name remains the question ID, while the matched rule ID groups the counts.

`npm run fixtures:record` records the active live versions, preserving their complete metadata, once both buildings have been checked in the real run. It refuses to overwrite an existing file or record a mismatched source. `fixtures/trust/README.md` explains the independent citation test command and its original recorded evidence.

The active recorded provider prefers `fixtures/checked-live.json` once that command has captured the real runs. The original authored cases remain as deterministic regression examples, and a separate runtime test validates the actual recordings, including saved per-option verdicts when live provenance exists. Recording fixtures is still pending; no generated stand-in is presented as a real live result.

Official references: [Claude structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs), [TypeSafe TypeScript citation recipe](https://docs.typesafe.ai/cookbooks/citation_check/typescript), [TypeSafe SDK](https://docs.typesafe.ai/sdk/javascript), [Vercel TypeSafe API](https://vercel.com/docs/ai-gateway/sdks-and-apis/typesafe), [gateway OIDC](https://vercel.com/docs/ai-gateway/authentication-and-byok/oidc), [Opus pricing](https://www.anthropic.com/claude/opus).

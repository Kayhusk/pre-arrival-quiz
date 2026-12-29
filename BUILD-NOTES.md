# Build notes

## Hosting


Deploy this repository as an **Other** project on Vercel, Node **24.x**, region **iad1**. `vercel.json` supplies `npm ci`, build command `npm run build:hosted`, the `api/index.ts` Node Function and an all-path rewrite. No start command or long-running server is used online. The empty `static/` output directory leaves asset handling inside the protected function. Runtime config, fixtures, rules and public files are explicitly included in the function bundle. Local `npm start` remains a separate server entry.

Connect the Neon integration without a connection-name prefix. Configure environment values through the project, never in Git:

| Name | Use |
| --- | --- |
| `DATABASE_URL` | App queries through the pooled address |
| `DATABASE_URL_UNPOOLED` | Direct address for the numbered migration command |
| `DEMO_ACCESS_CODE` | Shared demo password, chosen by the owner |
| `APP_ORIGIN` | Optional exact HTTPS origin override for a custom host, without a trailing slash |

No origin needs typing for a normal preview. The function accepts exactly the hosts supplied by `VERCEL_URL`, `VERCEL_BRANCH_URL` and `VERCEL_PROJECT_PRODUCTION_URL`, and uses the host the visitor requested for forms and copied links. An arbitrary Host header is rejected. `NODEJS_HELPERS` is unnecessary: the app reads the native stream without accessing Vercel's lazy body helper. The tests exercise that combination.

`hostedAccess` in config.json selects `code` or `open`. With `code`, a one-field access page signs the browser in using a host-only Secure, HttpOnly, SameSite=Lax cookie. Only its stylesheet and two fonts are available before sign-in. Set `DEMO_ACCESS_CODE` to a long random value meeting `demoAccess.minimumLength` after trimming. The cookie lasts `demoAccess.sessionDays`; changing the code invalidates existing signatures. Programs can still send HTTP Basic with any nonempty name. A wrong code waits `demoAccess.failureDelayMs`; parallel wrong requests can overlap this delay. There is no shared lockout. A missing or short configured code answers 401 without loading the database. A missing origin or database leaves the hosted entry closed with 503; an unrecognized host gets 421. There are no separate staff identities: everyone admitted can see guest answers and staff pages.

Only a reviewed settings-file change selects `open`; environment values cannot open the app. In that mode pages, files and APIs need no code, including writes, so use made-up guests only. Origin checks, host checks and body limits still apply. Responses carry `X-Robots-Tag: noindex, nofollow, noarchive` and robots.txt disallows all crawling; these are crawler requests, not access controls. An explicit positive `hostedDailyQuizLimit` is required: the hosted service reserves its shared budget durably before any call, failed attempts included. The configured limit is 10 attempts across all houses per UTC day, in both open and code modes.

`npm run build:hosted` runs the checks, then **one explicit `npm run migrate` command during the build** against `DATABASE_URL_UNPOOLED`. Functions never apply migrations on startup. Migration checksums prevent silently changing already-applied SQL. The app uses parameterized unnamed queries, transaction-local clients, no session settings and no temporary tables. Vercel's `attachDatabasePool` manages idle connections at suspension.

For a disposable PostgreSQL database, set both environment URLs, run `npm run migrate`, then `npm run test:postgres`. This writes synthetic bookings and retains them as evidence. `npm run test:postgres` itself has not yet run against a hosted PostgreSQL. The Vercel build, migrations, routing and Neon connection were tried by hand on 29 December 2026: both buildings, nine made-up guests from booking to score, front desk and manager. The deployed access prompt still needs a browser check. Locally, the same hosted handler is tested over HTTP with a PGlite store, including rejected writes without a code.

Current official docs checked: [Node Functions and TypeScript](https://vercel.com/docs/functions/runtimes/node-js), [native helpers](https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration), [configuration, regions and included files](https://vercel.com/docs/project-configuration/vercel-json), [system URLs](https://vercel.com/docs/environment-variables/system-environment-variables), [pool suspension](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package), [Neon integration variables](https://neon.com/docs/guides/vercel-managed-integration).


## Checks and repairs

The recorded app was checked through both buildings, booking to result to desk and manager. Tests cover every option combination, weighted scoring, saved revisions, repeated submission, persistence, stale desk actions, one-step undo and synthetic seeding. Local Chromium walks at 390 px and 320 px checked forms, browser Back, corrections and page width. Calendar checks run two days, one week and six months after the day of the run, with offsets in config.json. A stale page before sending redirects to a fresh check page rather than submitting newer, unseen answers.

Real browser testing found that Referrer-Policy no-referrer made same-origin form submissions send Origin: null. The policy is now same-origin; foreign and null origins remain rejected. A shared clock fixes booking, page and message dates after midnight and across year boundaries.

Missed right options are distinct from wrong picks. One evidence selector supplies result, desk and copied message. Every issue remains visible; copying does not mark sent, and undoing settled preserves sent. A changed or unreachable rules page keeps the desk list. Removed sentences are marked and excluded from the ready message. Yesterday's arrivals remain visible.

The live path uses streamed structured Claude output and independent full-page Jev checks. Interrupted calls get one retry within the total deadline. A failed checker call rejects its question after retry, while other checked questions survive. Costly rejected rules cause a refill. Missing topics warn staff; fewer than five distinct checked rules refuses a quiz. Right-answer supporting sentences prevent duplicates under different names. The report keeps error names, HTTP status and stop reasons without request text or credentials.

Extra rounds and learning checks retain a valid quiz if they fail or run out of time. Each round leaves the configured activation reserve; an optional refill has its own shorter limit. Refill targets an uncovered heading or a rejected rule costlier than kept rules under that heading, without a separate list of kinds. Selection protects losing-stay, lockout and towing rules before learned rules, so learning displaces only fee or information questions. A learned question counts as asked again only when its right evidence addresses the old belief and the independent relation check finds that its right answer contradicts that belief. Different generated names keep a retry from being excluded as already covered.

Relative bundled rules are read in process, avoiding hosted deployment sign-in. Generation API receipts omit checked candidates and answer keys. Rules views share a durable 30-second reading, and the desk loads arrivals together rather than querying each guest separately. The security header permits connect-src 'self' for the desk refresh.

The streamed core 65e7075 was exercised with real providers on ten rules pages at once. Nine produced checked quizzes in 57 to 84 seconds; the page with three rules was refused. Both supplied buildings' actual outputs are retained unchanged in fixtures/checked-live.json, including source, settings, usage and verdicts. Harbor Lofts took 59 seconds and about 15.5 cents, with 9 of 10 questions kept; Pine Court took 64 seconds and about 17.4 cents, with 10 of 10 kept. These are now the no-key runtime quizzes. fixtures/recorded.json remains only as authored regression cases. Automated tests use stand-ins and recorded transports without paid calls. The exact joined candidate still needs independent review. Hosted PostgreSQL test command, deployed sign-in, physical devices and assistive technology remain unchecked.

## Known limits

When a new quiz is requested, aggregate mistakes select up to three rules to ask from another side. A rule needs at least ten answers and 70% missed; both limits are checked settings. The writer receives only deciding rules sentences, earlier generated questions and the most common generated wrong option. Guest names and free text do not enter the request. All new candidates pass the same code and Jev checks, and old attempts remain fixed. The manager compares old and new question groups; this is a comparison, not proof of cause. Until ten guests answer the new question it advises waiting, while the button remains available.

In open testing, a visitor can spend a building's daily quiz-making allowance. A failed rules fetch spends an attempt although no AI call was made. A slow rules address can hold one reading for its configured timeout; simultaneous views share it. Guest links are bearer capabilities, and staff have no separate accounts. Use made-up guest data only.

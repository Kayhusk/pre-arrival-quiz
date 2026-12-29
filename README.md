<picture>
  <source media="(prefers-reduced-motion: reduce), print" srcset="docs/figures/top-still.svg">
  <img src="docs/figures/top.svg" width="100%" alt="House rules quiz. A few questions before the trip, no surprises at the garage. An orange van waits in front of a garage with a 2.0 m sign. A quiz card asks: Will a 2.3 m van fit? The answer, No, is ticked.">
</picture>

# Pre-arrival house rules quiz

Before a stay, a guest answers short questions on the house rules so nothing surprises them at the door. The front desk sees who needs a message before check-in. The manager sees which rules guests still miss. The score is stored, and it never blocks a stay.

**Real:** Node 24 and TypeScript app, REST API, PostgreSQL online (PGlite locally), tested scoring, live Markdown rules fetched from an address, and Claude questions checked by code and TypeSafe Jev. **Proof of concept:** made-up guests, no hotel system, no outbound messages, and shared access codes.

The REST API, data model, settings, and hosting setup are in [BUILD-NOTES.md](BUILD-NOTES.md).

## HOW TO RUN

All guests and bookings are made up, so please use invented names. My AI key runs until 28 January 2027.

1. **Online:** Open [pre-arrival-quiz.vercel.app](https://pre-arrival-quiz.vercel.app) and click **Try it as a guest** with no code for a sample stay. **Front desk** (`DESK_ACCESS_CODE`) and **Manager** (`MANAGER_ACCESS_CODE`) each have a code in my email, with **Sign out** in the header. Writing new questions works online, up to three times a day for each building.
2. **Locally, no keys:** Runs on two checked sets saved from live runs. On `127.0.0.1` without codes, both staff areas open and say so. Writing new questions is off.
3. **Locally, live AI:** Set `ANTHROPIC_API_KEY` (Claude) and `AI_GATEWAY_API_KEY` (Jev). `.env.example` lists both names. Both keys are needed so the writer never grades itself.

```sh
npm ci && npm run build && npm start   # Node 24
```

Open `http://127.0.0.1:8813`. Run `npm run seed:demo` for sample guests whose arrival dates stay current. To use another rules page without code changes, set `rulesUrl` in `config.json` to a direct raw Markdown link (`gist.githubusercontent.com` for a Gist; redirects are rejected). Defaults point to the raw files on GitHub. Restart, open **Questions** under **Manager**, and click **Write new questions**.

## ASSUMPTIONS

**The five decisions**

1. **Unsupported question:** Code and Jev drop any option, heading, or question the rules do not back, try one more round if needed, and never show unchecked questions to a guest.
2. **"Passed" and staff views:** Nobody fails. Guests see "You knew 6 of 8 rules" before their score. The front desk sees **To contact** and **Good to tell them**, and the manager sees **Missed rules**.
3. **Retakes:** Each guest gets one locked try. Reloading restores saved answers or the result, and only **That works for me** and **I need help with this** can change later.
4. **Immutable once answered:** Rules text, rule IDs, questions, options, key, order, weights, answers, and score never change in place. Updates create a new version.
5. **"Most missed" list:** Staff check whether a question is fair and can click **Take this question out** (down to five). A taken-out question stays out for that rule until its sentence in the house rules changes. Staff then clarify the rule or booking message, and misses never change the key.

**How the questions and score work**

- Before Question 1, **Your stay** asks four plain trip questions (car, animal, visitors, arrival time). The front desk skips rules that do not apply, while rules for every guest stay on.
- One right answer earns 4 only for that pick. Two right answers earn `4 * max(0, right / 2 - wrong / 2)`. Ticking every box earns 0, explained before Question 1.
- "I'm not sure" earns 0. Weights grow 10% per question (`1, 1.1, 1.21, ...`), cheapest mistake to costliest.
- Buildings list required topics (`mustAsk`) in `config.json`. If a required topic has no surviving question, the manager chooses **Try again** or **Use them anyway**.
- On the test set, Jev caught all 44 planted mistakes and lost none of the 44 good answers. In 42 harder cases it missed 2, so an answer now needs 0.8 to pass.
- In 0.3.0 runs on 29 December, Harbor Lofts finished 3 of 3 sets in 108 to 120 seconds (30 to 34 cents each). Pine Court finished 3 of 3 in 61 to 68 seconds (18 to 20 cents each).

The diagrams below show how questions are checked and the 0.2.0 test results (before the extra 0.3.0 checks).

<picture>
  <source media="(prefers-reduced-motion: reduce), print" srcset="docs/figures/route-still.svg">
  <img src="docs/figures/route.svg" width="390" alt="In this example, the fictional Harbor Lofts has a 2.0 m garage limit. Claude drafts about a dozen questions with quotes from the rules. Code checks quotes and numbers in right answers. Jev, the AI checker, checks each option against the full page without seeing the key. If a topic the building wants is missing, the app tries again. It keeps a set of 5 to 8 questions that passed. An AI test guest with a 2.3 m van chose street parking after the quiz. The desk can copy a message for guests who need help. Managers see which rules guests miss most and can rewrite them before the next quiz.">
</picture> <picture>
  <source media="(prefers-reduced-motion: reduce), print" srcset="docs/figures/tests-still.svg">
  <img src="docs/figures/tests.svg" width="390" alt="An early version passed 11 tests but nobody could submit a form in a browser. In another run with 37 passing, Back still failed three times. Back now works. The quiz ignored a request for card details hidden on the rules page. Given two full rules pages, Jev caught all 44 planted errors and kept all 44 valid choices. It missed 2 of 42 harder cases. The cutoff chosen afterward blocks both because Jev was less than 80% sure. Ten pages at once yielded nine quizzes at 57 to 84 seconds and about 14.7 to 23.3 cents each. One page had three rules, fewer than the five required. AI test readers. Edward Bowie, v0.2.0.">
</picture>

## NOT BUILT

- Personal logins, sending messages, a hotel booking system, and deleting guest data. Signing out ends the session in this browser; a copied session would last up to three days.
- A tracing tool like Langfuse. Generation steps log as JSON lines and show on **Questions**.
- Editing topics or `mustAsk` in the browser, full non-English support, background rule checks, and retakes.

## AI LOG

AI agents (Claude, Codex, and Gemini) wrote the code, reviewed each other, and played first-time readers. I set the goal, challenged wrong results, and decided what ships. [How that team works](docs/how-i-work-with-ai.md) and [what the tests caught](docs/how-it-was-tested.md) have their own pages. The prompt is in `src/generation-request.ts`.

- **Trusting the questions:** Every agent advised against Jev from memory. I sent them to its docs, and all flipped.
- **No hint of the count:** I rejected "choose 2" because it hides what guests do not know. Wrong picks lower the score instead.
- **No guest wait:** Questions are written once per rules version, in the background so a manager can leave the page.
- **Learning from mistakes:** Past misses guide new questions only when enough real guests repeat a mistake (samples excluded), and never change right answers.
- **Attacking ideas first:** Critiquing designs before code caught a hole that paid 2.67 of 4 on questions with one right answer.
- **Fresh readers and real runs:** AI readers (not real guests) caught "you're all set" when pets went unasked. Real runs caught blocked forms with 11 tests green, 3 of 37 green tests failing two days ahead, and Claude calls dropping after a minute of silence until replies streamed.
- **My own check after 0.2.0:** Going through the app and code myself found staff pages open without sign-in and a front desk list so long that nobody would read it. It also found headings not checked against the rules, code that broke when wording changed, an exam-like tone, and a README that was too long. Those changes are 0.3.0.

## TIME SPENT

- First complete version online: 02:15 to 06:11 on 29 December 2026, just under four hours (wall-clock with parallel AI; I directed rather than typing by hand).
- Then I went through it myself as guest, front desk, manager, and in the code, and fixed what I found, from 06:11 on. That is version 0.3.0.

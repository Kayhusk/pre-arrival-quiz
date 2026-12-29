# Pre-arrival house rules quiz

A guest answers a short quiz about the house rules before they arrive. The front desk sees who has misunderstood something that matters, early enough to help, with a message ready to copy. The manager sees which rules guests get wrong most. The score is stored and never blocks a stay.

**Real:** the app reads any Markdown rules page, Claude writes the questions, code and a second AI check every answer against the page, and nothing unchecked reaches a guest. Scoring is plain, tested code. PostgreSQL online, PGlite on your computer.

**Proof of concept:** made-up bookings and guests, no hotel system, no messages sent by the app, no staff accounts.

## HOW TO RUN

1. **Online:** the link is in my mail. If it asks for a code, the code is there too. Making a new quiz works there, three times a day per building, ten in all.
2. **On your computer, no keys:** everything runs with two checked quizzes saved from real runs. Only "Make a new quiz" is off.
3. **On your computer, live:** set `ANTHROPIC_API_KEY` (Claude writes) and `AI_GATEWAY_API_KEY` (Jev checks). The names are in `.env.example`. Both are needed, because the writer doesn't grade its own work. If one is missing, the manager's page says which.

You need Node 24.

```sh
npm ci
npm run build
npm start
```

Open http://127.0.0.1:8813, pick a building, make up a name. For nine made-up guests in every state, run `npm run seed:demo` while the app is running, then open **Front desk** and **Manager**. The guest's score is at the front desk under **Score**.

**Your own rules page:** set `rulesUrl` of a building in `config.json` to a direct address of a Markdown file (for a Gist, the `gist.githubusercontent.com` address, because redirects are refused), restart, and press **Make a new quiz** on the manager's page. A new building is one more entry there. No code changes.

## ASSUMPTIONS

**The five decisions**

1. **A question the rules don't support:** it is thrown out before anybody sees it, one more round fills the gaps, and if fewer than five are left there is no new quiz.
2. **"Passed":** nobody fails; the front desk sees by arrival day what to settle with whom, with the rule and a ready message, and the score one click away.
3. **Retake:** one try per guest; reloading brings back the saved answers, and sending twice changes nothing.
4. **What never changes once a guest has answered:** rules text, questions, options, right answers, order, weights, answers and score; a new quiz is a new version for new guests.
5. **The "most missed" list:** staff first check whether the question is fair, then make the rule or the booking message clearer. When staff make a new quiz, the app asks again about up to three rules missed by at least 70% of ten or more guests, from another side. Every new answer passes the same checks; guest mistakes never change what is right.

**Scoring**

- One right option: 4 points for exactly that one, otherwise 0. Two right options: `4 × max(0, right picks / 2 − wrong picks / 2)`.
- This changes the brief's formula in one point: ticking everything would have earned full points. Without a wrong pick it is the brief's formula.
- Guests are not told how many options are right, because that hides what they don't know. "I'm not sure" is its own box and earns 0.
- Weights are 1, 1.1, 1.21 and so on. Points of 4 and 2 give 6.2 / 2.1 = 2.95. Questions run from the cheapest mistake to the costliest, so the costliest counts most.

**Choosing the questions**

- Five to eight: required topics first, then rules whose mistake costs the stay, a lockout or towing, then up to three learned rules, then everything else by cost.
- Whether something has to be settled before arrival belongs to the rule. The app never guesses it about a guest.
- If the rules page changes, new guests wait for a new quiz. The front desk keeps its list and sees which rules are no longer on the page.
- The manager compares answers to an earlier question with answers to the new one. Once ten guests have answered the new question, those newer answers decide whether to ask again. These are different guests and questions; the comparison does not prove what caused a change.

**How sure the checking is**

- Code checks that every quote is on the page and that numbers in right answers match. Jev, a model made for checking claims against a source, then judges every option against the whole page.
- Measured on 88 answers with known results, half of them wrong on purpose: all 44 wrong ones caught, none of the 44 good ones lost.
- In my last test it read ten rules pages at once: the two from the brief, a third made-up building, and seven written to trip it up. Nine became quizzes, each in 57 to 84 seconds for 15 to 23 cents. On the English pages at least 9 of 10 questions passed every check. The tenth page had only three rules and was refused.
- A third made-up building, kept apart from implementation, ran with one settings entry and its page, without a code change.

## NOT BUILT

- Sending messages, the hotel's booking system, staff accounts, deleting guest data after a while. Use made-up names only.
- A button to take a question out and a box "This is about me" for the guest. These come next.
- A second try, or a rerun that skips known questions: after seeing the answers it would only test memory.
- Rules pages in other languages work only partly: the number check doesn't know that 18:00 is 6 PM and throws such questions out.
- Watching a rules page in the background. Page views reuse the last reading or failed reading for up to 30 seconds. Making a quiz always reads it again before and after.

## AI LOG

AI wrote the code. I run a small team of AI agents (Claude, Codex and Gemini) that build, review and play the test readers. I set the goal, asked the questions below, and decided what changed. [How that team works](docs/how-i-work-with-ai.md) and [what the tests caught](docs/how-it-was-tested.md) have their own pages. What the app itself tells Claude is in `src/generation-request.ts`.

What I asked for, what came back, and what I changed:

- **Can we trust the questions?** I got a plan where every question carries the exact sentence from the rules and code checks that it's there. I asked for certainty on top of that and brought in Jev, a model made for checking claims. Every agent advised against it. I had seen its cookbook, so I sent them back to read it. All of them changed their minds. Measured on 88 answers, 44 of them wrong on purpose, it caught all 44 and lost none of the good ones.
- **"How does this defeat the purpose of what we're building or not?"** The plan was to tell guests "choose 2", so that nobody gets full points by ticking everything. That hides exactly what a guest doesn't know. Now nobody is told the number, and a wrong tick takes points away.
- **Guests don't wait.** I didn't want anyone sitting in front of a loading page. So a quiz is made once per building and version of the rules, checked and saved before a guest opens it.
- **It should learn.** I asked for an app that gets better from what guests do. What came back had a limit I agreed with: guests can change what is asked, never what is right. A rule that most guests get wrong is asked again from another side. In the first live run one of those questions asked past the mistake, so it went back.
- **Attack it first.** Before any code, I had every agent attack its own idea and everyone else's. That is how the last hole in the scoring came out: on a question with one right answer, one right and one wrong tick still earned 2.67 of 4 points. Now it earns 0.
- **People who know nothing about it.** I asked for readers without any background at every stage. One played a guest with a tall van and a dog, and the result said "you're all set" although the quiz had never asked about pets. Now the result names what it didn't ask. These readers were AI too, not real guests.
- **Don't reinvent the wheel, leave no debt.** The checking follows Jev's own recipe. Buildings, models, limits and points are settings. A third building took one entry and no code.

Where the AI was wrong and it took a real run to see it: every form was refused in a real browser while 11 tests were green, 37 tests were green and three of them would have failed two days later, and calls to Claude were cut off after a minute of silence.

## TIME SPENT

- Start: 02:15 on 29 December 2026, after reading your mail and the brief.
- Deciding what to build: until 02:35. Building, reviewing and testing side by side: from 02:35 to 05:58.
- Counted separately: a short video.

This is time on the clock with several agents working in parallel. I made the decisions; I did not write the code by hand.

## For developers

**Data flow:** rules address → Markdown → Claude → checks by code → checks by Jev → choice of questions → frozen quiz version → a guest's answers → score → front desk and manager.

**Tables** (`migrations/`): `quiz_versions` holds the frozen quiz with its rules text, `attempts` one try per guest with answers and score, `arrivals` the made-up bookings, `desk_actions` what staff marked as sent or settled, `generation_runs` every attempt to make a quiz, also the failed ones, with what was thrown out and why, time and cost.

**If something goes wrong:** Claude and Jev have time limits and one more try, 240 seconds in total. A malformed answer is thrown away. If no checked quiz comes out, the last one stays available while the address is down if it matches the last saved rules text. A changed page pauses new starts until a matching quiz is checked. Two presses at once make one quiz. Old pages can't overwrite newer entries; they get a 409.

**REST API.** Errors are JSON with `error` and `message`. If the online version asks for a code, send it as the password with HTTP Basic, any user name.

| Address | What it does |
| --- | --- |
| `GET /api/health`, `GET /api/buildings` | Is it running, and with which buildings |
| `POST /api/arrivals` | Make a booking: `buildingId`, `guestName`, `arrivalDate`; answers with the guest's link |
| `GET /api/guest/:token` | Quiz and saved answers; the right answers only after sending |
| `POST /api/guest/:token/attempts` | Start, or come back to, the one try |
| `PATCH /api/guest/:token/attempts/:id` | Save answers (`revision`, `answers`) |
| `POST /api/guest/:token/attempts/:id/submit` | Send (`revision`, `confirmUnanswered`), answers with the score |
| `GET /api/desk?buildingId=…` | Arrivals, what to settle, message to copy |
| `POST /api/desk/:arrivalId/actions` | `sent`, `settled` or `undo`, with `attemptId`, `revision`, `initials` |
| `GET /api/manager?buildingId=…` | Rules by how many guests missed them |
| `POST /api/buildings/:id/quizzes` | Make a new quiz |
| `GET /api/buildings/:id/quizzes` | How the last one went, without the right answers |

```sh
curl -H 'Content-Type: application/json' \
  --data '{"buildingId":"harbor-lofts","guestName":"Demo","arrivalDate":"YYYY-MM-DD"}' \
  http://127.0.0.1:8813/api/arrivals
```

**Settings:** models, limits, prices, the 0.8 threshold and the buildings are in `config.json`, checked at every start. **Tests:** `npm run build` runs them all without a paid call; `npm run test:calendar` runs them on later dates. **Hosting:** one Vercel function with Neon; the steps are in [BUILD-NOTES.md](BUILD-NOTES.md).

**Sources:** [Claude structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs), [Jev's citation check recipe](https://docs.typesafe.ai/cookbooks/citation_check/typescript), [Jev through Vercel's AI Gateway](https://vercel.com/docs/ai-gateway/sdks-and-apis/typesafe).

<picture>
  <source media="(prefers-reduced-motion: reduce), print" srcset="docs/figures/top-still.svg">
  <img src="docs/figures/top.svg" width="100%" alt="House rules quiz. A few questions before the trip, no surprises at the garage. An orange van waits in front of a garage with a 2.0 m sign. A quiz card asks: Will a 2.3 m van fit? The answer, No, is ticked.">
</picture>

# Pre-arrival house rules quiz

Guests answer short house-rules questions before arrival so nothing surprises them at the door. The front desk sees who needs a message; the manager sees missed rules. Scores never block a stay.

<a href="https://pre-arrival-quiz.vercel.app/film.mp4"><picture><source media="(prefers-reduced-motion: reduce), print" srcset="docs/figures/film-still.png"><img src="docs/figures/film.gif" width="560" alt="Watch the film. At night, an orange van of 2.3 m rolls up to a garage of 2.0 m, touches the beam and rolls back."></picture></a>

[Watch the film](https://pre-arrival-quiz.vercel.app/film.mp4): 56 seconds, with sound, works without.

**Real:** Node 24 app, REST API, PostgreSQL online (built-in database locally), tested scoring, editable house rules, questions written by Claude and checked by code plus Jev, a second AI that only checks claims against a text. **Proof of concept:** made-up guests, no hotel system, no outbound messages. Staff pages are open on purpose so anybody can try them.

API, data model, settings, and hosting: [BUILD-NOTES.md](BUILD-NOTES.md).

## HOW TO RUN

All guests and bookings are made up; use invented names. My AI key runs until 28 January 2027.

1. **Online:** Open [pre-arrival-quiz.vercel.app](https://pre-arrival-quiz.vercel.app). Guest, front desk, manager and **Manager > House rules** need no code. New questions can be written up to 20 times a day per building, with 20 runs a day across the site. These limits are in `config.json`.
2. **Locally, no keys:** Three saved, checked sets. Question writing is off; changing rules, Undo and version history still work.
3. **Locally, live AI:** Set the keys for Claude and Jev from `.env.example` (18 to 34 cents per set). I had credit for both, and with a separate checker Claude doesn't grade its own questions.

```sh
git clone --branch change-1 --single-branch https://github.com/Kayhusk/pre-arrival-quiz.git
cd pre-arrival-quiz
npm ci && npm start   # Node 24
```

`npm run build` runs the type check, all tests and the format check, and takes a few minutes.

Open `http://127.0.0.1:8813`; `npm run seed:demo` in a second terminal adds sample guests at Harbor Lofts and Pine Court. Linden House starts with an empty desk. All three buildings read the rules files in this folder until somebody saves an edit in **Manager > House rules**. After that, the saved version is the source for guests, the desk and the AI, across restarts and deployments. That page has **Undo** and **Earlier versions**. The desk sees a saved change on its next refresh, without a cache wait or redeploy.

To require staff codes again, set `staffPagesNeedCode` to `true` in `config.json` and provide the two distinct staff codes described in `.env.example`. The sign-in code remains in the app. Use made-up guests in this public demo.

**See a rule change reach the front desk** (local, no keys)

1. Run `npm start`. No key or settings change is needed.
2. In a second terminal, run `npm run seed:demo` for sample guests. Open `http://127.0.0.1:8813/desk?building=harbor-lofts` and press **Mark as sent** for Sam Rivera, who comes by car. Sam now has the pre-arrival message.
3. Open **Manager > House rules** for Harbor Lofts. Beside the parking price press **Change**, replace `$18` with `$25`, and **Save**. Return to the desk and refresh. Sam's card has one draft; **Rule changes this week**, below the guests, shows both prices and why Mia Grant and Paul Shaw, who have no car, are left out.
4. On Sam's card, press **Copy message**, send it yourself, then **Mark as sent**. The app sends nothing itself. On the rules page press **Undo** and refresh the desk. Only Sam needs a correction. Editing the bundled file is also possible locally until the first save on the rules page.

If you change words, add a rule or take one out, press **Choose who needs to know**. Pick its readers and **Save**. A price or clock-time change keeps the saved readers; a new meaning waits for the desk. The sample rules have sample reader choices, not choices checked by a hotel employee. An internet rules address keeps the refresh interval in `config.json` so an unavailable site doesn't delay every click.

How it works: [the approach in five lines](docs/change-1.md) and [its limits](docs/change-1-limits.md).

## ASSUMPTIONS

**The five decisions**

1. **Unsupported question:** Whatever the rules page doesn't support is dropped, with one more round if too little is left. Guests never see an unchecked question.
2. **"Passed" and staff views:** Nobody fails. Guests see which rules apply to their stay and what they missed. The results page shows no score. The front desk sees whom to contact, what to arrange, and which guests are worth a question or a word. The manager sees **Missed rules**, without guest names.
3. **Retakes:** One locked try. Reloading restores progress. After sending, a guest can still press **Yes, that all works** or **I need help with this**.
4. **Immutable once answered:** Nothing changes under a sent answer. A new rule or question makes a new version.
5. **"Most missed" list:** The manager rewords the rule, or takes the question out for new guests. Misses never change the key.

**Questions, scoring, and fallback**

- **Your stay** asks four trip facts (car, animal, visitors, early or late arrival) before Question 1 so staff skip rules that do not apply.
- **Scoring** departs from the brief: wrong picks subtract, or ticking everything would earn full points (guests read that ticking everything doesn't help). With one right answer it's 4 or 0; with two it's `4 * max(0, right / 2 - wrong / 2)`. "I'm not sure" is 0; weights grow 10% per question, cheapest to costliest.
- **Timeouts and fallback:** If a link is bad or the AI times out, guests keep the questions they had. A draft without a required topic waits for the manager. Any edit of the rules page pauses the old questions, because a new sentence can overturn an old answer. Until new ones are written, guests get the rules to read.

<picture>
  <source media="(prefers-reduced-motion: reduce), print" srcset="docs/figures/route-still.svg">
  <img src="docs/figures/route.svg" width="390" alt="The way of one rule, a 2.0 m garage limit. Claude drafts about a dozen questions with quotes. Code checks quotes and numbers. Jev checks each option against the full page without the key. If a required topic is missing, there is one more round. 5 to 8 questions stay. A test guest with a 2.3 m van chose street parking. The desk copies a message for guests who need help. The manager sees which rules guests miss most.">
</picture>

## NOT BUILT

- New questions go live once checked, with no preview or switch back to the old set.
- Personal logins, outbound messages, booking sync, deleting guest data. One visitor can use up the day's 100 sample stays.
- External tracing, browser topic editing, full non-English support, background rule checks, retakes.
- Still open from my audit ([details](CHANGELOG.md)): a correction can be too short to explain itself, and guests don't give an arrival time.

## AI LOG

AI agents (Claude, Codex, Gemini) wrote code, made the drawings and the film, reviewed each other, and tried the app as first-time readers. I set the goal, challenged results, audited the app, and decided what shipped. Details: [how I work with AI](docs/how-i-work-with-ai.md), [how it was tested](docs/how-it-was-tested.md), `src/generation-request.ts`.

- **Checking AI:** Every AI agent advised against Jev, from memory. I sent them to its documentation, and all changed their minds.
- **Scoring and learning:** I rejected "choose 2" because it hides what guests don't know. A rule that many guests miss is asked again from another side. That's built and tested; no real guest has used it yet.
- **First-time readers and my audit:** AI readers (not real guests) caught "you're all set" when pets went unasked. My 0.2.0 audit had 34 points, such as open staff pages, a flooded desk list, and code tied to English wording. Version 0.3.1 closed 30; [the changelog](CHANGELOG.md) names the other four. This demo deliberately opens staff pages again so anyone can try it.

## TIME SPENT

Total for the app on 29 December 2026: about seven hours (02:15 to about 09:30, wall-clock with parallel AI; I directed).

- First version online: 02:15 to 06:11 (just under four hours).
- My audit (guest, desk, manager, code) and fixes: 06:11 to about 09:30.
- Added later by AI agents and approved by me: the film (about 14:15) and version 0.3.1 (about an hour in the afternoon).

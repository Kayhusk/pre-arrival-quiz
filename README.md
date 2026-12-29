<picture>
  <source media="(prefers-reduced-motion: reduce), print" srcset="docs/figures/top-still.svg">
  <img src="docs/figures/top.svg" width="100%" alt="House rules quiz. A few questions before the trip, no surprises at the garage. An orange van waits in front of a garage with a 2.0 m sign. A quiz card asks: Will a 2.3 m van fit? The answer, No, is ticked.">
</picture>

# Pre-arrival house rules quiz

Guests answer short house-rules questions before arrival so nothing surprises them at the door. The front desk sees who needs a message; the manager sees missed rules. Scores never block a stay.

<a href="https://pre-arrival-quiz.vercel.app/film.mp4"><picture><source media="(prefers-reduced-motion: reduce), print" srcset="docs/figures/film-still.png"><img src="docs/figures/film.gif" width="560" alt="Watch the film. At night, an orange van of 2.3 m rolls up to a garage of 2.0 m, touches the beam and rolls back."></picture></a>

[Watch the film](https://pre-arrival-quiz.vercel.app/film.mp4): 56 seconds, with sound, works without.

**Real:** Node 24 app, REST API, PostgreSQL online (built-in database locally), tested scoring, house rules read from a link, questions written by Claude (AI writer) and checked by code plus TypeSafe Jev (second AI that only checks claims against text). **Proof of concept:** made-up guests, no hotel system, no outbound messages, shared staff codes.

API, data model, settings, and hosting: [BUILD-NOTES.md](BUILD-NOTES.md).

## HOW TO RUN

All guests and bookings are made up; use invented names. My AI key runs until 28 January 2027.

1. **Online:** Open [pre-arrival-quiz.vercel.app](https://pre-arrival-quiz.vercel.app) and click **Try it as a guest** (no code). **Front desk** and **Manager** codes are in my email (**Sign out** in header); new questions can be written up to three times a day per building.
2. **Locally, no keys:** Two saved, checked sets; both staff areas open on `127.0.0.1`. Question writing is off.
3. **Locally, live AI:** Set `ANTHROPIC_API_KEY` (Claude) and `AI_GATEWAY_API_KEY` (Jev) from `.env.example`. I had credit for both, and splitting writer from checker keeps the writer from grading itself (18 to 34 cents per set).

```sh
git clone https://github.com/Kayhusk/pre-arrival-quiz.git
cd pre-arrival-quiz
npm ci && npm run build && npm start   # Node 24
```

Open `http://127.0.0.1:8813`; run `npm run seed:demo` in a second terminal for sample guests. To test another rules page, edit `rulesUrl` in `config.json` (defaults: GitHub), restart, and open **Manager > Questions**.

## ASSUMPTIONS

**The five decisions**

1. **Unsupported question:** Code and Jev drop unsupported options, headings, or questions, retry once if needed, and never show unchecked questions.
2. **"Passed" and staff views:** Nobody fails. Guests see "You knew 6 of 8 rules" before their score. The front desk sees who to contact, what to arrange, who to ask, and what is good to tell. The manager sees **Missed rules**, without guest names.
3. **Retakes:** One locked try. Reloading restores progress; only **That works for me** and **I need help with this** change.
4. **Immutable once answered:** Rules, questions, keys, weights, answers, and scores never change in place; updates make new versions.
5. **"Most missed" list:** Staff click **Take this question out** (down to five; stays out until that sentence changes) and clarify the rule. Misses never change the key.

**Questions, scoring, and fallback**

- **Your stay** asks four trip facts (car, animal, visitors, early or late arrival) before Question 1 so staff skip rules that do not apply.
- **Scoring** departs from the brief by subtracting wrong picks, because proportional scoring pays full points for ticking everything (explained upfront). One right pick earns 4 alone; two earn `4 * max(0, right / 2 - wrong / 2)` (one right, one wrong = 0). "I'm not sure" is 0; weights grow 10% per question, cheapest to costliest.
- **Timeouts and fallback:** If a link is bad or the AI times out, guests keep the questions they had. A draft without a required topic waits for the manager's **Try again** or **Use them anyway**. Any edit of the rules page pauses the old questions, because a new sentence can overturn an answer that still stands word for word. Until new ones are written, guests get the rules to read.

<picture>
  <source media="(prefers-reduced-motion: reduce), print" srcset="docs/figures/route-still.svg">
  <img src="docs/figures/route.svg" width="390" alt="In this example, the fictional Harbor Lofts has a 2.0 m garage limit. Claude drafts about a dozen questions with quotes from the rules. Code checks quotes and numbers in right answers. Jev, the AI checker, checks each option against the full page without seeing the key. If a topic the building wants is missing, the app tries again. It keeps a set of 5 to 8 questions that passed. An AI test guest with a 2.3 m van chose street parking after the quiz. The desk can copy a message for guests who need help. Managers see which rules guests miss most and can rewrite them before the next quiz.">
</picture>

## NOT BUILT

- New questions go live once checked, with no preview or switch back to the old set.
- Personal logins, outbound messages, booking sync, deleting guest data. Sign out clears this browser (copied sessions last three days); one visitor can use up the day's 100 sample stays for everyone.
- External tracing (steps show on **Questions** and log as JSON), browser topic editing, full non-English support, background rule checks, retakes.
- Still open from my audit: the app reads from English words whether a rule is about a second car or an early or late arrival, and a correction can be one sentence that explains too little on its own ([details](CHANGELOG.md)).

## AI LOG

AI agents (Claude, Codex, Gemini) wrote code, made the drawings and the film, reviewed each other, and tried the app as first-time readers. I set the goal, challenged results, audited the app, and decided what shipped. Details: [how I work with AI](docs/how-i-work-with-ai.md), [how it was tested](docs/how-it-was-tested.md), `src/generation-request.ts`.

- **Checking AI:** Every agent opposed Jev from memory; I sent them to its docs, and all flipped.
- **Scoring and learning:** I rejected "choose 2" because it hides what guests don't know. When enough real guests miss the same rule, new questions ask about it from another side. Right answers never change because of it.
- **First-time readers and my audit:** AI readers (not real guests) caught "you're all set" when pets went unasked. My 0.2.0 audit found open staff pages, a flooded desk list, unchecked headings, code tied to English wording, an exam tone, and a long README. Versions 0.3.0 and 0.3.1 fixed those, except for one piece of the wording problem (see **Not built**).

## TIME SPENT

Total for the app on 29 December 2026: about seven hours (02:15 to about 09:30, wall-clock with parallel AI; I directed).

- First version online: 02:15 to 06:11 (just under four hours).
- My audit (guest, desk, manager, code) and fixes: 06:11 to about 09:30.
- Added later that day, made by AI agents and approved by me: the film (about 14:15) and version 0.3.1 with most of what was still open from my audit (about an hour in the afternoon).

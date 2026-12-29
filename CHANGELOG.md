# Changelog

Each version is one state of the app that was reviewed as a whole. The number matches `package.json`.

## 0.3.1, 29 December 2026

AI agents checked the 34 points of my audit again on the version that was online. 25 were closed and 9 were not, one of them because a late change had brought it back. This version closes five of those nine. The other four stand under **Still open**.

**What guests notice**
- The result page starts with **What you missed**. The rules on what they bring come after it, and no rule stands there twice. If everything they missed is about one thing they told us, such as the car, it stays together in that card.
- Questions with several choices say **Pick what's right**, and the start page says that a question can have more than one right answer. **Pick everything that's right** was confusing where only one could be right.

**What front desk staff notice**
- **Good to tell them** is one line per guest, with the rule, the message and the buttons one press away. Among 20 made-up guests, 3 stand as open cards instead of 14.
- **Good to ask them** is new: guests with nothing to arrange or tell them so far, who skipped **Your stay** or aren't sure about something that would have to be arranged. Until now they stood under **Nothing to do**. A message with the question is ready.
- Whoever left such a thing open and also missed a rule the desk should mention stays where they were, and until they arrive their message asks the same question. Only whoever pressed **I need help with this** or sent no answers gets a message without it.

**What developers notice**
- The storage code for the desk only reads and writes. `desk-rows.ts` decides what each guest needs, and `message.ts` writes the message.
- Every request answered with an error writes one JSON line, except for missing pages and visits without a sign-in: which page and what the visitor got, with the app's error code or the place in the code where there is one. So does a rules page that can't be read, and a guest who can't start because the questions are paused. No guest link, name, answer or error text is in it.
- `GET /api/desk` has a new state, `ask`, and a new field, `unsaid`.

**Still open**
- Whether a rule is about a second car or an arrival outside check-in hours is still read from its English words.
- A correction can be one sentence that explains too little on its own.
- **Your stay** asks if a guest arrives early or late, not at what time.
- The README is still long: a first-time reader skimmed its second half.

## 0.3.0, 29 December 2026

This release came from my own walkthrough of 0.2.0 as a guest, at the front desk, as a manager, and in the code.

**What guests notice**
- The start page opens without a code via **Try it as a guest**, creating a sample stay that shows nothing from other guests.
- The welcome page explains the score up front and links to **Read the house rules first**.
- A short **Your stay** step before Question 1 asks neutral trip facts (car, animal, visitors, early or late arrival) so staff skip rules that do not apply.
- Questions say **Pick one** or **Pick everything that's right**, and picking an answer turns off **I'm not sure** even without JavaScript.
- Whoever says yes to a car, an animal or visitors reads every house rule on it, whatever the questions asked.
- The result page opens with **That works for me** and **I need help with this**, puts what you missed ahead of what was not asked, shows "You knew 6 of 8 rules" before the score, and replaces harsh wording and looping error links.

**What front desk staff notice**
- **Front desk** has its own access code (`DESK_ACCESS_CODE`), separate from Manager, with **Sign out** and **Add a booking** behind it.
- Arrivals split into who to contact, **To arrange**, **Good to tell them**, and **Nothing to do**, leaving out rules that do not apply. **I need help with this** always puts a guest on the list. So does a yes to an animal, a car or visitors that no question covered, and a half-right answer about something the guest brings and has to arrange.
- **To arrange** holds guests who bring a car or an animal and know the rule, and everybody who arrives outside check-in hours, until somebody presses **Arranged**. Nobody who arrives today or tomorrow and still needs something stands behind a closed fold.
- One copied message lists every missed rule that applies, what has to be arranged first, and every house rule on what the guest brings; **Settled** splits into **Arranged** and **Not about this guest**.
- The score is off the desk, and sample guests keep arrival days relative to today so the list stays active.

**What managers notice**
- **Manager** has its own access code (`MANAGER_ACCESS_CODE`) and never sees guest names or guest links.
- **Missed rules** comes first, ranked by share of guests asked (sample guests are labelled and excluded from learning). The list stays when the rules page changes or can't be read; only answers about a changed rule are left out. It quotes the sentence most guests missed.
- **Questions** is now its own page and shows all four answers of each question. **Write new questions** runs in the background so you can leave the page and shows each step in plain words. **Take this question out** pulls a bad question for new guests down to five, and keeps it out for that rule until its sentence in the house rules changes. If a required topic is missing, the draft waits for **Try again** or **Use them anyway**.

**What developers notice**
- Split HTTP routing, storage, generation, views, copy, and message building into single-purpose files.
- Unified `topics` and per-building `mustAsk` in `config.json`, while locking the scoring contract (`src/quiz-contract.ts`) and calibration cutoffs (`src/judge-limits.ts`) in code.
- Added stable per-building rule IDs (`building_rules`), idempotent request keys (`request_results`), jittered retries with `Retry-After` (`src/provider-call.ts`), structured JSON step logs (`src/run-log.ts`), tighter learning thresholds (`5` guests and `50%` share), live default `rulesUrl`, and checks on headings, questions, and quotes.
- A new building or an edited rule needs no code and keeps the build green. A saved set that no longer matches its rules page is not used.
- The API says which header or building is missing, and whether a question takes one answer or several. `localhost` forwards to `127.0.0.1`.
- Without keys, the app runs on two sets written by the 0.3.0 engine.

## 0.2.0, 29 December 2026

The app writes its own questions now.

- "Make a new quiz" is the first thing on the manager's page, and the page says what is happening while it works. Claude reads the house rules and writes the questions. Code checks every quote and number, and a second AI, Jev, judges every answer against the whole page. What isn't clearly supported is thrown out.
- If too few questions survive, or an important rule falls out, there is one more round. With fewer than five there is no new quiz.
- The app learns from guests: a rule that most of them got wrong is asked again from another side, and the manager sees whether it got better.
- The result names the parts of the house rules it didn't ask about. Before, it could say "you're all set" about a rule nobody had asked.
- When the rules page changes or can't be reached, the front desk keeps its list. Before, one changed word emptied it.
- Guests whose arrival day has passed stay on the desk's list. Before, they disappeared at midnight.
- The manager's page ranks only answers given under today's rules and shows who picked what.
- The online version can be locked with one access code.
- Without any keys, the app runs with two quizzes saved from real runs.

## 0.1.0, 29 December 2026

The first working version, with recorded questions. No AI calls yet.

- A guest answers eight questions about one of two buildings, once, and sees what to arrange before arrival, with the exact words from the house rules.
- Scores follow the brief: 4 points per question, weights growing by 10 percent. One addition: wrong picks take points away, so ticking everything earns nothing.
- The front desk sees who needs a message before arrival, copies it, and marks it sent and settled.
- The manager sees which rules guests get wrong most.
- Questions, answers and scores are stored in a database: PGlite on your own computer, PostgreSQL online.
- Pull requests and the main branch are tested on GitHub, also with the date moved ahead.

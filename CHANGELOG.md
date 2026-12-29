# Changelog

Each version is one state of the app that was reviewed as a whole. The number is the one in `package.json`.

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

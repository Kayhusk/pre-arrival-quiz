# Changelog

Each version is one state of the app that was reviewed as a whole. The number is the one in `package.json`.

## 0.1.0, 29 December 2026

The first working version, with recorded questions. No AI calls yet.

- A guest answers eight questions about one of two buildings, once, and sees what to arrange before arrival, with the exact words from the house rules.
- Scores follow the brief: 4 points per question, weights growing by 10 percent. One addition: wrong picks take points away, so ticking everything earns nothing.
- The front desk sees who needs a message before arrival, copies it, and marks it sent and settled.
- The manager sees which rules guests get wrong most.
- Questions, answers and scores are stored in a database: PGlite on your own computer, PostgreSQL online.
- Pull requests and the main branch are tested on GitHub, also with the date moved ahead.

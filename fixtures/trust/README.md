# Citation trust set

Harbor Lofts and Pine Court are the brief's synthetic rules pages. The two labelled sets contain 44 options each, including 44 planted mistakes across both houses. They come from the original labelled trial on 29 December 2026.

`recorded-jev.json` is the unchanged saved response table from the measured Jev trial, model `typesafe-ai/jev-1.16.0`. It includes whole-page and section-only checks. The offline command replays this evidence; it does not contact a model or claim to measure the current service.

Run `npm run trust:test` for the recorded table, or `npm run trust:test -- --live` to check the labelled sets using the configured official SDK and the current rules files. The live command is a paid operation for the environment owner to run. It prints a result table and writes no keys. Per-option errors count as failures, never as accepted answers.

The citation check follows TypeSafe's official TypeScript cookbook: https://docs.typesafe.ai/cookbooks/citation_check/typescript . The app uses the whole page and the probability of the required relation, as measured in this trial.

`question-checks.json` holds the saved answers behind the two later checks, from the same day and model. 14 made-up traps ran three times. 87 good questions, written for nine rules pages, show what each check would throw out. The same 348 answers with the quotes of another question show what a wrong quote gets past. Checking an answer against its one short quote would have lost 33 of 87 good questions, so the app checks it against all quotes of its question.

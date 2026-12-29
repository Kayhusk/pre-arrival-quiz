# Build notes

I asked AI to challenge the plan before writing code. A number appearing in a quote was not enough: a gym closing time could be mistaken for its opening time. I kept this case in the fixture checks and separated recorded quizzes from future generated candidates.

My first penalty formula gave partial credit for selecting every option when three were correct. I changed it to subtract the fraction of false options selected, and kept exact-match scoring when only one option is correct.

I chose PGlite, an existing embedded PostgreSQL package, so the local PoC can run without keys or a database account. It persists on disk but supports one app process; hosted serverless deployment will need shared PostgreSQL. This is a local PoC, not a deployed service.

Node's own HTTP/forms/test features avoid a framework, runtime settings live in config, behavioral tests precede completion claims. No live AI call belongs to step 1.

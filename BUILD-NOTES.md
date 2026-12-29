# Build notes

I asked AI to challenge the plan before writing code. A number appearing in a quote was not enough: a gym closing time could be mistaken for its opening time. I kept this case in the fixture checks and separated recorded quizzes from future generated candidates.

My first penalty formula gave partial credit for selecting every option when three were correct. I changed it to subtract the fraction of false options selected, and kept exact-match scoring when only one option is correct.

I chose PGlite, an existing embedded PostgreSQL package, so the local PoC can run without keys or a database account. It persists on disk but supports one app process; hosted serverless deployment will need shared PostgreSQL. This is a local PoC, not a deployed service.

The real browser caught a mistake the initial HTTP tests missed: a no-referrer policy made ordinary form POSTs send Origin: null, so the same-origin check rejected the app's own forms. The browser showed that header and the HTTP documentation explains it. A failing regression came first, then I changed the policy to same-origin. Capability paths still stay out of referrers sent outside the app, while legitimate forms retain an origin; null and foreign origins remain rejected.

The first recorded quizzes put the correct options first and used implausible wrong answers. I replaced them with plausible conflicting policies, varied positions frozen in each version, and added noise, deposits and Pine Court arrival coverage. Each option has its own exact sentence. A deposit distractor was still ambiguous: release within seven days does not exclude immediate release, so I changed it to a non-refundable fee. The conditional Pine arrival quote also needed the preceding 3 PM sentence to explain what “before that” refers to.

The desk initially mixed gym hours with things to arrange before arrival. I split actionable and informational issues and sorted actionable ones by their frozen question weights, using the same order in the ready text. The manager now shows wrong, unsure and left open separately and together. Copying a message still does not mark it sent, and sent still does not mean settled.

After debating retakes I chose one locked try per guest link. Reopening keeps the answers readable; a second try is rejected by the server. Numbered migrations and a database interface keep the storage replaceable without changing scoring or routes. A quiz records only its quiz settings, not host, port or changing page copy.

The second walk found that I counted a missed right option as a wrong pick, and selected evidence differently for the result, desk and copied message. I separated missed-only answers and gave all three one evidence function, including the check-in context. This step makes no live AI calls.

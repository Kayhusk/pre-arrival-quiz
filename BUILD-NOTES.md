# Build notes

AI was used to challenge the plan before implementation. A number appearing in a quote was not enough: a gym closing time could be mistaken for its opening time. The fixture checks retain this case and separate recorded quizzes from future generated candidates.

The first penalty formula gave partial credit for selecting every option when three were correct. It was changed to subtract the fraction of false options selected, retaining exact-match scoring when only one option is correct.

PGlite allows the local PoC to run without keys or a database account. It persists on disk but supports one app process; the hosted entry uses shared PostgreSQL. The hosted deployment remains unverified.

The browser caught a mistake the initial HTTP tests missed: a no-referrer policy made ordinary form POSTs send Origin: null, so the origin check rejected the app's own forms. The request header and HTTP documentation confirmed the cause. A regression was added and the policy changed to same-origin. Capability paths stay out of external referrers, while legitimate forms retain an origin; null and foreign origins remain rejected.

The first recorded quizzes put the correct options first and used implausible distractors. They were replaced with plausible conflicting policies, varied positions frozen in each version, and noise, deposit and Pine Court arrival coverage. Each option carries exact source evidence. A deposit distractor was ambiguous: release within seven days does not exclude immediate release, so the alternative became a non-refundable fee. Pine Court's arrival condition was widened to all arrivals; the evidence now states the key/ID requirements and concierge hours without an ambiguous “before that”.

The desk initially mixed gym hours with things to arrange before arrival. Actionable and informational issues are now separate, with actionable ones sorted by frozen weights in the same order as the ready text. The manager distinguishes wrong, missed-only, unsure and open. Copying does not mark sent; sent does not mean settled.

The retake decision became one locked try per guest link. Reopening keeps answers readable; a second try is rejected server-side. Numbered migrations and a database interface keep storage replaceable. A quiz records only its quiz settings, not host, port or changing page copy.

Testing found that a missed right option was counted as a wrong pick, and evidence differed across the result, desk and copied message. Missed-only answers now have their own category, and one evidence selector supplies all three surfaces.

Adversarial checks found a malformed-path server crash, cached failed startup, stale-form navigation loss, a stale desk action overwriting a colleague's state, and undo clearing both sent and settled. Regressions cover each failure. Full source hashes now pause only the changed building, including added exceptions that leave old quotes intact. This increment makes no live AI calls.

Moving the test clock past December exposed three failures: page rendering used the real day while the store used its injected clock. All pages and copied dates now share that clock. Calendar verification runs the suite on 31 December and 2 January. Readable GET destinations after every guest form prevent browser Back from meeting a sent form; going on finds unseen questions, then open ones, then the check page. The desk returns to the guest just changed. The hosted password is checked before database initialization, and the seed command shares the server's runtime address settings.

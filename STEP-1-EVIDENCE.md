# Step 1 candidate evidence

Run from the repository with Node 24. `npm ci` installed the locked dependencies. `npm run build` passed the type check and 21 tests. The tests include all 16 combinations for each of 16 recorded questions, an independent weighted example, both buildings' API journeys, no-script forms, draft revision conflicts, repeated/concurrent submission, a single locked try, persistence after close/reopen, separate sent/settled state, manager omission counts and source context across guest/desk/message. Candidate selection and quiz-only settings have focused checks. The hosted access handler was exercised locally over HTTP: pages, assets and APIs require the shared password, and an unauthorized write creates no booking.

`node scripts/verify-rules.ts <challenge-file>` confirmed both rule files match the supplied annexes, excluding trailing blank lines. `git diff --check` passed. No AI or key was used by the app.

In Chromium, the repaired Pine Court flow was taken from the real booking form through all eight open questions, confirmation and result. Both the 3 PM context and concierge hours remain visible. At 390 px and 320 px the result had no horizontal overflow. A second walk confirmed the manager's missed-only wording, shared late-arrival evidence and friendly copied date.

The final fresh review database contains a new Harbor Lofts “Demo tall van” journey through the actual forms: unsure on gym, other questions open, and the 2.5 m van plus booking picks on parking. Confirmation and result succeeded; the result states the 2.0 m limit. Existing earlier demo databases were preserved, not deleted. New reviews use `data/review-step1`, with recorded revision 3 only.

Still unverified: normal/hosted PostgreSQL driver against a live server, Vercel bundle and routing, deployed access prompt and Neon connection, a physical phone and assistive technology. The local PGlite tests are not evidence for those. The protected deployment needs a smoke test after its environment is connected.

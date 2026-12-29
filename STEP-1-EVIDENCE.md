# Step 1 candidate evidence

Run from the repository with Node 24. `npm run build` checks types and behavioral tests. Coverage includes all 16 combinations for each of 16 recorded questions, an independent weighted example, both buildings' API journeys, no-script forms, saved revision conflicts, repeated/concurrent submission, one locked try, persistence after close/reopen, desk state revisions and one-step undo, omission counts, shared evidence, source changes, retry after failed startup and the repeat-safe nine-guest demo command. The hosted access handler is exercised locally over HTTP: pages, assets and APIs require the shared password, and an unauthorized write creates no booking.

The repaired increment passed 29 tests and type checks. Its live demo setup created nine guests. Chromium confirmed five Pine Court rows, both Noise and Pool visible in the information summary, the universal arrival condition, no obsolete after-11-PM condition and no horizontal overflow at 390 px.

The joined page revision passes 37 tests and type checks. Chromium at 390 px exercised answer, Next, browser Back and Next: the previous question and saved pick returned, with revision 1, and Next continued at revision 2 without an error. A persisted `pageshow` event with a deliberately stale DOM revision reloaded it to revision 2. This separately exercises the restore handler; native Back in this session used a fresh page load. At 320 px, the building chooser, Pine Court desk and manager had no horizontal overflow. HTTP regressions cover both identical stale answers continuing and conflicting stale answers showing the saved question, with API conflicts still returning 409.

`node scripts/verify-rules.ts <challenge-file>` confirmed both rule files match the supplied annexes, excluding trailing blank lines. `git diff --check` passed. No AI or key was used by the app.

In Chromium, both buildings were taken from a real booking form through confirmation and result. A 2.5 m van pick showed the contradictory 2.0 m limit. At 390 px and 320 px the result had no horizontal overflow. Concierge hours, missed-only counts and friendly copied dates were checked across the guest result, desk and message. The final joined pages still require an independent end-to-end check.

The seed command creates made-up examples through the API and is tested twice against a fresh store: nine creations, then nine skips, with prior desk actions unchanged. Old synthetic databases are preserved rather than silently reset.

Still unverified: PostgreSQL against a live server, Vercel bundle and routing, deployed access prompt and Neon connection, a physical phone and assistive technology. PGlite tests are not evidence for those. The protected deployment needs a smoke test after its environment is connected.

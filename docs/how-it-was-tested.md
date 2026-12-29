# How the house rules quiz was tested

<img src="figures/garage-still.svg" width="640" alt="A test deliberately marked &quot;Only vehicles taller than 2.0 m fit in the B1 garage&quot; as correct. Jev caught the reversal. The garage has a maximum height of 2.0 m.">

AI agents wrote the code and ran automated checks. I set the goal, audited the live app and code myself, and decided what changed.

See the [planted test](../fixtures/trust/harbor-lofts.json#L237-L243), [parking rule](../rules/house-rules-harbor-lofts.md#parking), and [Jev's catch](../fixtures/trust/recorded-jev.json#L1024-L1037). Separately, an AI reader with a 2.3 m van chose street parking after reading the result.

## What reaches a guest

<picture>
  <source media="(prefers-reduced-motion: reduce), print" srcset="figures/questions-still.svg">
  <img src="figures/questions.svg" width="640" alt="A Harbor Lofts quiz from version 0.2.0. Claude drafted 10 questions. Jev split 50/50 on service animal paperwork, so that question failed. Nine passed and the app chose eight.">
</picture>

1. **Claude writes** four answers with quotes; code checks shape, page quotes, numbers in right answers, and answer leaks.
2. **Jev reads** the full page without the key (0.8 cutoff). In the 0.2.0 run drawn above, Jev was split 50/50 on one answer about service animal papers, so [that question](../fixtures/recorded-live-0.2.0.json#L2634-L2745) dropped out.
3. **Headings, questions, and quotes** are checked too (`0.6` for wording, `0.5` for all quotes of a question). Mid-run rule edits cancel activation.

## Caught and missed, side by side

<img src="figures/judge-still.svg" width="640" alt="With just the gym section, Jev rejected a true answer. Only the check-in section said the same code works for the elevator. Reading the full page gave Jev the missing fact.">

- **Main option check (0.8 limit):** On the saved 88-option set across both pages (`fixtures/trust/recorded-jev.json`), Jev caught all 44 planted mistakes and lost 0 of 44 good answers. A separate earlier trial of 42 harder options (sums, times, exceptions; data not in this repository) missed 2 at 0.70 and 0.62, setting the 0.8 limit.
- **Before-arrival check:** Yes-or-no prompts got 14 to 21 of 26 right (5 to 12 missed). "What does this rule decide?" got 34 of 34 (26 original plus 8 new). On 30 fresh questions it got 28 of 30 right and missed 2, including [Pine Court late arrivals](../rules/house-rules-pine-court.md#arrival) until all arrival sentences were passed.
- **Headings and quotes (separate trial, saved in `fixtures/trust/question-checks.json`):** Across 14 wording traps run three times (42 runs), 0 were judged wrongly at the app's limits (0.6 for wording, 0.5 for all quotes of a question). Without the 0.6 limit, the model picked the wrong label on 2 runs of an answer-leaking heading; 0.6 and code both block it. Across 87 good questions from nine pages, checking one short quote per answer lost 33 (not used); checking wording and all quotes together lost 3 (1 wording, 2 quotes). On 348 swapped-quote answers, 2 single answers passed and 0 whole questions got through.

## What broke, and my 0.2.0 audit

<picture>
  <source media="(prefers-reduced-motion: reduce), print" srcset="figures/repairs-still.svg">
  <img src="figures/repairs.svg" width="640" alt="Selecting everything earns zero. A rule edit preserves 33 desk buttons. Future dates pass. Back works. One answer streamed for 64 seconds without being cut off. Results link to topics the quiz skipped or only partly covered.">
</picture>

With 37 tests green, an AI reader hit form-resubmission errors three times on Back. Earlier Claude calls dropped after 60 seconds of silence before streaming fixed them, and one reader saw "you're all set" when pets went unasked.

After 0.2.0 went online, I walked through the app and code myself. That check found staff pages open without a sign-in, a front desk list so long that nobody would read it, headings and quotes that were not checked against the rules, code that broke when English wording changed, an exam-like tone, and a README that was too long. Version 0.3.0 fixed most of it. AI agents then checked all 34 points again on the version that was online: 25 were closed and 9 were not, one of them because a late change had brought it back. Version 0.3.1 works on those nine, and [what is still open](../CHANGELOG.md) stands at its end.

## Real runs and strange rules pages

**Version 0.3.0 (29 December):**
- **Finished 0.3.0 engine:** Harbor Lofts finished 3 of 3 complete sets in 108 to 120 seconds (30 to 34 cents each). Pine Court finished 3 of 3 complete sets in 61 to 68 seconds (18 to 20 cents each).
- **Ten strange pages (just before the last 0.3.0 repairs):** 6 sets went live, 3 were held because a required topic (`mustAsk`) was missing, and 1 page with three rules was refused as intended.

**Version 0.2.0 (before the extra 0.3.0 checks):**
- **Ten strange pages:** 9 of 10 pages produced a quiz in 57 to 84 seconds (14.7 to 23.3 cents each), and the 3-rule refusal took 21 seconds (6 cents). An unseen building took one settings entry and no code. Hidden card-detail instructions were ignored, 24 KB of stories kept both costly rules at the end, and Spanish rejected "6 PM" for "18:00".
- **First online Harbor Lofts run (0.2.0):** 10 of 10 questions passed in 56 seconds (15.1 cents).

<details>
<summary>See how many questions passed for each page (0.2.0 ten-page run)</summary>

<img src="figures/pages-still.svg" width="640" alt="Questions that passed. Harbor Lofts, conflicting rules and a list each kept 9 of 10. Pine Court, a new house, hidden AI instructions and stories each kept 10 of 10. Passing mentions kept 14 of 15 and Spanish kept 6 of 14. Three rules produced no quiz because five different rules must pass.">

</details>

Replay saved checks offline with `npm run trust:test` ([trust fixture details](../fixtures/trust/README.md)).

## What was not tested

Real guests, physical phones, screen readers, Safari, and Firefox. Browser runs used Chromium at phone and desktop widths, and test readers were AI.

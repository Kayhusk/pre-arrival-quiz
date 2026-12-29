# How I work with AI

AI wrote the code for this app. I set the goal, held the keys, pushed back when something was off, and made every product decision.

One model checking its own work misses the same things twice, so I run AI agents on models from three companies and separate building from checking. The reviewer never edits what it checks, sending anything that fails back to the author. The outside reader uses another company's model so it reads the app cold instead of sharing the builder's blind spots.

<picture>
  <source media="(prefers-reduced-motion: reduce), print" srcset="figures/work-still.svg">
  <img src="figures/work.svg" width="640" alt="Edward Bowie sets the goal and decides what ships. An AI builder and two AI designers make the app. The designers check each other. A separate AI reviewer and an outside AI reader send issues back to the authors for fixes and another check.">
</picture>

## Six habits, and what each one caught here

1. **Attack the idea before writing code.** Scoring was wrong three times on paper. Ticking every box earned full points. The first fix told guests how many answers are right. I asked how that defeats the purpose; none of the six had asked.
2. **Read the source before you advise.** All six advised against Jev from memory. I had seen its examples and sent them to the official page, and all six changed their minds.
3. **Measure, don't argue.** On 88 labelled options, 44 of 44 planted mistakes were caught and 0 of 44 good answers were lost. A separate earlier trial of 42 harder cases (not in this repository) missed 2, setting the 0.8 limit.
4. **Nobody approves their own work.** The reviewer caught that the online version could never have read its own rules page before deployment. Moving the clock two days ahead also broke three green tests.
5. **Mix the models.** The outside reader caught that the same rule got a new name in one question out of three, so the manager's list would have counted it twice.
6. **Give test readers a job, not a question.** "You arrive tomorrow with a tall van and a dog" finds more than "what do you think?". One reader pressed Back three times and hit an error page each time, with 37 tests green.

## What this doesn't replace

AI test readers aren't guests. Green tests aren't proof. Somebody still has to walk the live app and own what it is for.

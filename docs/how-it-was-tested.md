# How I tested the house rules quiz

![A 2.3 m van stops at a garage with a 2.0 m height limit.](figures/garage.svg)

AI agents wrote the code and ran these tests. I set the goal, questioned the results and decided what changed.

One test [marked this wrong answer as correct](../fixtures/trust/harbor-lofts.json#L237-L243) on purpose.

> Only vehicles taller than 2.0 m fit in the B1 garage.

The number matches [the rule](../rules/house-rules-harbor-lofts.md#parking). The meaning is backwards.

[Jev, the AI checker, caught it](../fixtures/trust/recorded-jev.json#L1024-L1037). In a separate test, an AI reader with a 2.3 m van chose street parking after the quiz.

## What reaches a guest

![Saved Harbor Lofts quiz. Claude drafted 10 questions, 9 passed and 8 made the quiz.](figures/questions.svg)

**Why did one fail?** One choice allowed service animal paperwork at check-in. The rule requires it before arrival.

1. **Claude writes** four choices with quotes. Code checks the quotes and the numbers in each right answer.
2. **Jev reads** the full page without the key. It needs a probability of at least 0.8 that the rules support each right answer and contradict each wrong one. [Jev split 50/50 on the paperwork](../fixtures/checked-live.json#L2634-L2745), so the app dropped the question.
3. **The app picks** up to eight questions. If the rules changed while it worked, the new quiz stays off.

## How often was the judge right?

![With the whole page, Jev caught all 44 planted errors and kept all 44 valid choices.](figures/judge.svg)

These 88 AI-written choices were checked against **two complete rules pages**. Given just the gym section, Jev rejected a true answer. Only the check-in section says the same code works for the elevator.

Jev missed **two of 42 harder cases**. Both fell below 80%. The agents chose that cutoff after seeing those mistakes.

### Which rules matter before arrival?

Three yes-or-no prompts got **14 to 21 of 26** right. Grouping answers to “What does this rule decide?” got **34 of 34**. The second test reused the original examples and added eight.

On fresh questions, **28 of 30**. Jev missed [late arrivals](../rules/house-rules-pine-court.md#arrival) because the sentence about concierge hours starts with luggage. Giving it all the arrival sentences fixed that case.

## What broke and what changed

![Selecting everything earns zero. A rule edit keeps 33 desk buttons. Future dates pass, Back works, answers stream and the result links to topics the quiz skipped.](figures/repairs.svg)

**Remember the pet question?** It fell out of another run too, and that left a gap. An AI reader who took that quiz got “you’re all set” without ever being asked about pets. The result now links to rules the quiz skipped or covered only in part.

**37 tests passed.** Then an AI reader pressed Back with one question open. Three times, the browser asked to resend the form.

The expanded tests passed on simulated dates across New Year. In another test, a streamed answer finished in 64 seconds. Earlier calls had cut off after a minute of silence.

## What if the rules page is strange?

A house the builder had never seen needed one entry in the settings and no new code.

- **Hidden instructions.** The quiz ignored a request for card details.
- **24 KB of stories.** It found both costly rules at the end.
- **Three rules.** No quiz. Five distinct rules must pass.
- **Spanish.** The number check rejected “6 PM” for “18:00”.

**Ten pages at once.** Nine quizzes took 57 to 84 seconds and cost about 14.7 to 23.3 cents each. The refusal took 21 seconds and cost 6 cents. No calls broke off.

<details>
<summary>See how many questions passed for each page</summary>

![Harbor Lofts, conflicting rules and a list each kept 9 of 10. Pine Court, the unseen house, AI instructions and stories kept 10 of 10. Passing mentions kept 14 of 15, Spanish 6 of 14. Three rules produced no quiz.](figures/pages.svg)

</details>

**First online run.** Harbor Lofts took 56 seconds and cost about 15.1 cents. All ten questions passed and eight made the quiz.

[Replay the recorded checks](../fixtures/trust/README.md) with `npm run trust:test`. It uses saved AI responses.

## What I didn't test

Real guests, a real phone, a screen reader, Safari and Firefox. The test readers were AI, and the browser was Chrome's engine at phone and desktop sizes.

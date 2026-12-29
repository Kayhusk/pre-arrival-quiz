# How I work with AI

AI wrote the code for this app. I set the goal, held the keys, pushed back when something was off, and made the decisions.

One model checking its own work misses the same things twice. So I don't use one. I run a small team of AI agents on models from three companies, and I keep building and checking apart:

- **One builder** puts all the code together.
- **Two designers** own the screens. Each looks at the other's work.
- **One reviewer** tries to break every version and never edits what it checks. What fails goes back to whoever built it.
- **One outside reader**, on another company's model, reads everything as if for the first time.
- **Me.** I say what it's for, challenge the ideas, and have the last word.

![I set the goal. AI reviewers send findings back to the authors for a fix and another check. I decide what ships.](figures/work.svg)

## Six habits, and what each one caught here

1. **Attack the idea before writing code.** The scoring was wrong three times on paper. Ticking every box earned full points. The first fix told guests how many answers are right. I asked: how does this defeat the purpose? None of the six had asked that.
2. **Read the source before you advise.** All six were against using Jev, from memory. I had seen its examples and sent them to the official page. All six changed their minds.
3. **Measure, don't argue.** 88 answers, 44 of them wrong on purpose. Jev caught all 44 and lost none of the good ones.
4. **Nobody approves their own work.** The reviewer found that the online version could never have read its own rules page, before it went online. It also moved the clock two days ahead, and three green tests failed.
5. **Mix the models.** The outside reader saw that the same rule got a new name in one question out of three, so the manager's list would have counted it twice.
6. **Give test readers a job, not a question.** "You arrive tomorrow with a tall van and a dog" finds more than "what do you think?". One of them pressed Back three times and hit an error page each time, with 37 tests green.

## What this doesn't replace

AI test readers aren't guests. Green tests aren't proof. And somebody has to know what the thing is for.

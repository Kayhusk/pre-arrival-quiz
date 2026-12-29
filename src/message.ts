import type { Question, QuestionResult, Unasked } from "./model.ts";
import { wholeRules } from "./whole-rule.ts";
import { listed, t } from "./text.ts";

export type Told = {
  question: Question;
  result: QuestionResult;
  /** How much it can cost this guest, see `riskOf`. */ risk: number;
  /** Has to be arranged before arrival. */ arrange: boolean;
  /** Has read the rule since and says it works. */ works: boolean;
};
export type MessageFacts = {
  /** "Hi Ana, this is the front desk at Harbor Lofts." */ hello: string;
  /** "tomorrow, Wed, Dec 30" */ arriving: string;
  past: boolean;
  /** The address of the house rules. */ rules: string;
  /** Everything this guest missed that may concern them. */ missed: Told[];
  /** What they said yes to and nobody asked them about. */ unasked: Unasked[];
  /** Topics the guest asked for help with, as they stand inside a sentence; '' for something else. */ help: string[];
  /** Nothing depends on it, it is only good to tell them. */ tell: boolean;
  /** Sent without one answer. */ blank: boolean;
  /** The rules page as it is now. */ page: string;
  /** Is this sentence still on it? */ stands: (sentence: string) => boolean;
};

/** The sentences that put right what this guest got wrong: first the one that says no to their pick, then what they missed. */
export function correction(question: Question, result: QuestionResult, page: string): string[] {
  return wholeRules(
    page,
    [...result.wrongOptionIds, ...result.missedOptionIds].map((id) => question.options.find((o) => o.id === id)!.quote),
  );
}
const about = (question: Question) => question.condition.replace(/[:.]$/, "");

/** The ready message for a guest who has sent the quiz: every rule they missed that may concern them, the costliest first, one line each. '' if there is nothing to say. */
export function guestMessage({
  hello,
  arriving,
  past,
  rules,
  missed,
  unasked,
  help,
  tell,
  blank,
  page,
  stands,
}: MessageFacts): string {
  const said = new Set<string>(),
    asked = help.some(Boolean)
      ? t("message.help", { topics: listed(help.filter(Boolean)) })
      : help.length
        ? t("message.help.any")
        : "";
  const byRisk = missed.toSorted((a, b) => b.risk - a.risk || Number(b.arrange) - Number(a.arrange));
  if (blank) {
    // Nobody reads eight rules in a message. What every guest has to do stands in full, the rest is a question.
    const plans = [
      ...new Set(
        byRisk
          .filter((m) => m.arrange && !m.question.everyone)
          .map((m) => about(m.question).replace(/^if (.)/i, (_, first: string) => first.toUpperCase())),
      ),
    ];
    return [
      `${hello} ${t(past ? "message.blank.past" : "message.blank", { arriving })} ${rules}`,
      asked,
      ...extra(),
      ...lines(byRisk.filter((m) => m.arrange && m.question.everyone)),
      plans.length
        ? `${t("message.plans")}\n${plans.map((plan) => `- ${plan}`).join("\n")}`
        : asked
          ? ""
          : t(past ? "message.blank.ask.past" : "message.blank.ask"),
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  const list = [...extra(), ...lines(byRisk)];
  if (!list.length && !asked) return "";
  const all = `${t("message.all")} ${rules}`,
    works = [...missed, ...unasked].every((m) => m.works);
  // One question per message: whoever asked for help is asked what they need, and only reads the rest.
  if (asked)
    return [
      `${hello} ${asked}`,
      ...(list.length ? [`${t(past ? "message.help.more.past" : "message.help.more")}\n${list.join("\n")}`, all] : []),
    ].join("\n\n");
  const open = tell ? "message.open.tell" : past ? "message.open.past" : works ? "message.open.works" : "message.open";
  return [
    `${hello} ${t(open, { arriving })}`,
    list.join("\n"),
    t(tell ? "message.reply" : works ? "message.ask.works" : "message.ask"),
    all,
  ].join("\n\n");

  /** What the guest is bringing or expecting, with what the house says about it. */
  function extra() {
    return unasked.map(({ says, rules: sentences, part, works }) => {
      sentences.forEach((rule) => said.add(rule));
      return `- ${says}: ${works ? t("message.works") : sentences.join(" ") || `${t("message.unasked")} ${rules}${part && `#${part}`}`}`;
    });
  }
  /** One line per heading, no sentence twice. */
  function lines(told: Told[]) {
    const out = new Map<string, string[]>();
    for (const { question, result, works, arrange } of told) {
      // Whoever has read the rule doesn't need it a second time, only what is still to do.
      const words = works
        ? arrange
          ? [t("message.works")]
          : []
        : correction(question, result, page).filter((rule) => stands(rule) && !said.has(rule));
      words.forEach((rule) => said.add(rule));
      if (words.length) out.set(about(question), [...(out.get(about(question)) ?? []), ...words]);
    }
    return [...out].map(([heading, words]) => `- ${heading}: ${words.join(" ")}`);
  }
}

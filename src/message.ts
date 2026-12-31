import type { DeskRow, Question, QuestionResult, Unasked } from "./model.ts";
import { wholeRules } from "./whole-rule.ts";
import { listed, t } from "./text.ts";
import { rulesLeft } from "./rules-page.ts";
import { topicsOf } from "./stay.ts";
import { config, type Building } from "./config.ts";
import { arrivalDay } from "./dates.ts";
import { onPage } from "./evidence.ts";
import { topicInSentence } from "./subjects.ts";
import { riskOf } from "./triage.ts";
import { ruleKey } from "./rule-changes.ts";

type HelpLine = Pick<DeskRow, "help"> & {
  actions: Pick<DeskRow["actions"], "messageSentAt" | "settledAt" | "outcome">;
};
export const asksForHelp = (row: HelpLine) =>
  !!row.help.length && !row.actions.settledAt && (!row.actions.messageSentAt || row.actions.outcome === "reopened");
export const helpTopics = (row: Pick<DeskRow, "help">) => row.help.filter(Boolean).map(topicInSentence);

/** Every rule update identifies its stay before quoting the changed words. */
export function ruleUpdateGreeting(hello: string, arrivalDate: string, today: string) {
  return `${hello} ${t(arrivalDate < today ? "updates.open.past" : "updates.open", { arriving: arrivalDay(arrivalDate, today) })}`;
}

export type Told = {
  question: Question;
  result: QuestionResult;
  /** How much it can cost this guest, see `riskOf`. */ risk: number;
  /** Has to be arranged before arrival. */ arrange: boolean;
  /** Has read the rule since and says it works. */ works: boolean;
};
export type MessageFacts = {
  changed?: boolean;
  arrangementCheck?: boolean;
  advice?: string[];
  adviceRules?: string[];
  /** "Hi Ana, this is the front desk at Harbor Lofts." */ hello: string;
  /** "tomorrow, Wed, Dec 30" */ arriving: string;
  past: boolean;
  /** The address of the house rules. */ rules: string;
  /** Everything this guest missed that may concern them. */ missed: Told[];
  /** What they said yes to and nobody asked them about. */ unasked: Unasked[];
  /** All topics the guest said yes to, whether the quiz asked about them or not. */ topics?: Unasked[];
  /** The rules behind the questions on arriving outside check-in hours. null: the quiz has none. */ arrivalRules?:
    string[] | null;
  /** Topics the guest asked for help with, as they stand inside a sentence; '' for something else. */ help: string[];
  /** Nothing depends on it and nothing has to be arranged, it is only good to tell them. */ tell: boolean;
  /** Sent without one answer. */ blank: boolean;
  /** What they left out of "Your stay" or aren't sure about, as long as asking still helps. */ unsaid?: string[];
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

/** The ready message for a guest who has sent the quiz: every rule they missed that may concern them, one line each: first what has to be arranged before arrival, then the costliest. '' if there is nothing to say. */
export function guestMessage({
  hello,
  arriving,
  past,
  rules,
  missed,
  unasked,
  topics = unasked,
  arrivalRules = null,
  help,
  tell,
  blank,
  unsaid = [],
  page,
  stands,
  advice = [],
  adviceRules = [],
  arrangementCheck = false,
  changed = false,
}: MessageFacts): string {
  const said = new Set<string>(adviceRules),
    asked = help.some(Boolean)
      ? t("message.help", { topics: listed(help.filter(Boolean)) })
      : help.length
        ? t("message.help.any")
        : "";
  const byRisk = missed.toSorted((a, b) => Number(b.arrange) - Number(a.arrange) || b.risk - a.risk);
  if (arrangementCheck && !asked)
    return [
      hello,
      ...advice,
      ...lines(byRisk),
      ...extra(),
      `${t("message.all")} ${rules}`,
      t("updates.arrangement.ask"),
    ]
      .filter(Boolean)
      .join("\n\n");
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
      ...advice,
      asked,
      ...extra(),
      ...lines(byRisk.filter((m) => m.arrange && m.question.everyone)),
      plans.length
        ? asks("message.plans", plans)
        : asked
          ? ""
          : t(past ? "message.blank.ask.past" : "message.blank.ask"),
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  const grouped = new Map<string, string[]>();
  for (const line of [...lines(byRisk), ...extra()]) {
    const at = line.indexOf(": "),
      heading = line.slice(0, at),
      words = line.slice(at + 2);
    grouped.set(heading, [...(grouped.get(heading) ?? []), words]);
  }
  const list = [...grouped].map(([heading, words]) => `${heading}: ${words.join(" ")}`);
  if (!list.length && !asked && !advice.length) return "";
  const all = `${t("message.all")} ${rules}`,
    works = [...missed, ...topics].every((m) => m.works);
  // One question per message: whoever asked for help is asked what they need, and only reads the rest.
  if (asked)
    return [
      `${hello} ${asked}`,
      ...advice,
      ...(list.length ? [`${t(past ? "message.help.more.past" : "message.help.more")}\n${list.join("\n")}`, all] : []),
    ].join("\n\n");
  const open = tell
    ? "message.open.tell"
    : past
      ? "message.open.past"
      : works
        ? changed
          ? null
          : "message.open.works"
        : changed
          ? "message.open.past"
          : "message.open";
  const reply = tell || works;
  // Where the rules need no answer, the question about the trip is the only one. Otherwise it follows the question about the rules.
  return [
    open ? `${hello} ${t(open, { arriving })}` : hello,
    ...advice,
    list.join("\n"),
    reply && unsaid.length ? "" : t(reply ? "message.reply" : "message.ask"),
    unsaid.length ? asks(reply ? "message.plans" : "message.plans.too", unsaid) : "",
    all,
  ]
    .filter(Boolean)
    .join("\n\n");

  /** What the guest is bringing or expecting, with what the house says about it. */
  function extra() {
    return topics.flatMap(({ id, says, rules: sentences, part }) => {
      const topic = config.topics.find((topic) => topic.id === id),
        words = topic?.words;
      // Whoever arrives early or late and was asked about exactly that needs no check-out rules on top.
      const open =
        topic?.stay?.onlyAdds && arrivalRules
          ? arrivalRules.filter((rule) => !said.has(rule))
          : words
            ? rulesLeft(page, words, [...said])
            : sentences.filter((rule) => !said.has(rule));
      open.forEach((rule) => said.add(rule));
      if (open.length) return [`- ${says}: ${open.join(" ")}`];
      return !sentences.length && part ? [`- ${says}: ${t("message.unasked")} ${rules}#${part}`] : [];
    });
  }
  /** One line per heading, no sentence twice. */
  function lines(told: Told[]) {
    const out = new Map<string, string[]>();
    for (const { question, result } of told) {
      const words = correction(question, result, page).filter(
        (rule) =>
          stands(rule) && !said.has(rule) && !adviceRules.some((already) => ruleKey(already).includes(ruleKey(rule))),
      );
      words.forEach((rule) => said.add(rule));
      const known = topics.find((topic) => topicsOf(question, config.topics).includes(topic.id)),
        heading = known?.says ?? about(question);
      if (words.length) out.set(heading, [...(out.get(heading) ?? []), ...words]);
    }
    return [...out].map(([heading, words]) => `- ${heading}: ${words.join(" ")}`);
  }
}

const asks = (label: "message.plans" | "message.plans.too", says: string[]) =>
  [t(label), ...says.map((topic) => `- ${topic}`)].join("\n");

/** A line of the desk, as far as its message needs it. */
export type Line = Pick<
  DeskRow,
  "arrival" | "quiz" | "state" | "arrange" | "issues" | "unasked" | "unsaid" | "help" | "blank"
> & {
  arrangementCheck?: boolean;
  actions: HelpLine["actions"];
  advice?: string[];
  adviceRules?: string[];
  settled?: boolean;
  building: Building;
  /** The day at the house. */ today: string;
  /** All topics the guest said yes to. */ topics: Unasked[];
  /** The questions on arriving outside check-in hours. */ arrivalQuestions: Question[];
  /** There is no quiz to send this guest to. */ rulesOnly: boolean;
  /** The rules page as it is now. */ page: string;
};
/** The message the desk copies for one guest: the way to the quiz, or what they missed and have to arrange. '' if there is nothing to say. */
export function deskMessage(line: Line): string {
  const { arrival, building, quiz, today, state, issues, arrivalQuestions, page } = line,
    stands = onPage(page);
  const arriving = arrivalDay(arrival.arrivalDate, today),
    past = arrival.arrivalDate < today,
    changed = !!line.advice?.length,
    plainHello = t("message.hello", { name: arrival.guestName, desk: building.desk, building: building.name }),
    hello = changed ? ruleUpdateGreeting(plainHello, arrival.arrivalDate, today) : plainHello,
    rules = `/rules/${building.id}`,
    unsaid = [...line.unsaid.skipped, ...line.unsaid.unsure];
  if (state === "ok") return "";
  if (state === "none")
    return past || line.rulesOnly
      ? `${hello} ${t(past ? "message.rules.past" : "message.rules")} ${rules}\n\n${t("message.reply")}`
      : `${hello} ${t("message.quiz", { n: quiz!.questions.length, arriving })} /guest/${arrival.token}`;
  if (state === "ask")
    return [
      changed ? hello : `${hello} ${t("message.open.works", { arriving })}`,
      ...(line.advice ?? []),
      asks("message.plans", unsaid),
      `${t("message.all")} ${rules}`,
    ].join("\n\n");
  return guestMessage({
    changed,
    arrangementCheck: line.arrangementCheck,
    advice: line.advice,
    adviceRules: line.adviceRules,
    hello,
    arriving,
    past,
    rules,
    missed: issues
      .filter((i) => !i.knew && i.applies !== "no")
      .map((i) => ({
        question: i.question,
        result: i.result,
        works: i.works,
        arrange: i.question.beforeArrival ?? true,
        risk: riskOf(i.question, i.applies),
      })),
    unasked: line.unasked,
    topics: line.topics,
    arrivalRules: arrivalQuestions.length
      ? wholeRules(
          page,
          arrivalQuestions.flatMap((q) => q.quotes),
        ).filter(stands)
      : null,
    help: asksForHelp(line) ? line.help.map((id) => id && topicInSentence(id)) : [],
    tell: !!line.settled || (!!line.help.length && !asksForHelp(line)) || (state === "tell" && !line.arrange),
    blank: line.blank && !line.settled,
    unsaid: past || line.settled ? [] : unsaid,
    page,
    stands,
  });
}

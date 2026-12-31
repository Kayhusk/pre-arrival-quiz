import { config, type Building } from "./config.ts";
import { inReadingOrder, onPage, ruleEvidence } from "./evidence.ts";
import { correction, deskMessage } from "./message.ts";
import { wholeRules } from "./whole-rule.ts";
import { appliesTo, isYes, notAsked, outsideHours, stayQuestions, topicsOf, unsaidOf } from "./stay.ts";
import { partAbout, rulesAbout } from "./rules-page.ts";
import { isHalf, isMissed, placeOf } from "./triage.ts";
import { dayInZone } from "./dates.ts";
import { demoArrival } from "./demo-date.ts";
import type { DeskRow, Issue, Question, Quiz } from "./model.ts";
import type { RulesState } from "./rule-source.ts";
import type { DeskRecord } from "./store-queries.ts";
import { isDue, ruleChanges, ruleKey, type RuleChange } from "./rule-changes.ts";
import { updateMessage, changeParagraphs, checksArrangement, type Updates } from "./store-updates.ts";
import type { Line } from "./message.ts";
import { t } from "./text.ts";

/** What stands for the whole house at this moment. */
export type HouseNow = {
  updates?: Map<string, Updates>;
  building: Building;
  /** null: a house without a checked quiz still has guests. */ currentQuiz: Quiz | null;
  /** Every version somebody has answered, and the current one. */ quizzes: Map<string, Quiz>;
  currentRules: RulesState;
  now: Date;
  /** The day at the house. */ today: string;
};

/** The lines of the desk: what each guest needs, why, and the message that is ready to copy. Reads nothing and saves nothing. */
export function deskRows(records: DeskRecord[], house: HouseNow): DeskRow[] {
  const { building, currentQuiz, quizzes, currentRules, now, today } = house,
    { topics } = config;
  const stands = onPage(currentRules.text),
    named = stayQuestions(topics, currentRules.text);
  const comparisons = new Map<string, RuleChange[]>();
  const quizPaused = currentQuiz?.rulesHash !== currentRules.hash;
  // Marks on a sample guest count on the day they were made, or the sample desk is empty after one visitor.
  const isToday = (at: string | null) => at !== null && dayInZone(building.timeZone, new Date(at)) === today;
  // What a guest said about the trip reaches the desk together with the answers, not before.
  return records.map(({ arrival: stored, attempt, actions, replies }) => {
    const arrival = demoArrival(stored, now),
      quiz = attempt ? quizzes.get(attempt.quizId)! : currentQuiz,
      stay = attempt?.submittedAt ? (attempt.stay ?? null) : null,
      said = replies ?? {};
    if (arrival.isDemo && !isToday(actions.messageSentAt)) actions = { ...actions, messageSentAt: null, sentBy: "" };
    if (arrival.isDemo && actions.settledAt && !isToday(actions.settledAt))
      actions = { ...actions, settledAt: null, settledBy: "", outcome: "" };
    const help = Object.keys(said).filter((topic) => said[topic] === "help");
    const issues: Issue[] = (attempt?.result?.questions ?? [])
      .map((result) => {
        const question = quiz!.questions.find((q) => q.id === result.questionId)!,
          about = topicsOf(question, topics);
        const applies = appliesTo(question, stay, topics),
          works = about.some((id) => said[id] === "works");
        const place = about.some((id) => said[id] === "help")
          ? ({ place: "contact", reason: "help" } as const)
          : placeOf({
              question,
              result,
              applies,
              reply: works ? "works" : null,
              brings:
                question.applicability?.kind !== "outside-checkin" &&
                about.some(
                  (id) =>
                    isYes(stay?.[id]?.answer) &&
                    topics.some((topic) => topic.id === id && topic.stay && !topic.stay.onlyAdds),
                ),
            });
        const evidence =
          isMissed(result) || isHalf(result)
            ? correction(question, result, quiz!.rulesText)
            : wholeRules(quiz!.rulesText, question.quotes);
        const says = evidence.flatMap((rule) => {
          if (stands(rule)) return [rule];
          if (!comparisons.has(quiz!.id))
            comparisons.set(quiz!.id, ruleChanges(quiz!.rulesText, currentRules.text, null));
          return comparisons
            .get(quiz!.id)!
            .filter(
              (c) =>
                c.before && (ruleKey(c.before).includes(ruleKey(rule)) || ruleKey(rule).includes(ruleKey(c.before))),
            )
            .map((c) => (c.unit.after ? c.after : t("updates.removed.card")));
        });
        return { question, result, knew: !isMissed(result) && !isHalf(result), applies, place, works, says };
      })
      .filter((i) => i.place.place !== "none" || !i.knew);
    const order = quiz
      ? inReadingOrder(
          quiz,
          issues.map((i) => i.question),
        )
      : [];
    issues.sort((a, b) => order.indexOf(a.question) - order.indexOf(b.question));
    // Nobody has asked this guest about it, so nobody knows whether it can be done: the desk hears of it before arrival, also from somebody who says that it works.
    // Where only a heading names the topic, `rules` is empty and `part` is its address on the rules page.
    const affirmative = Object.entries(stay ?? {})
      .filter(([, said]) => isYes(said.answer))
      .map(([id, said]) => ({ id, ...said }));
    const topicRules = quiz
      ? affirmative.flatMap(({ id, says }) => {
          const words = named.find((topic) => topic.id === id)?.words;
          return words
            ? [
                {
                  id,
                  says,
                  rules: rulesAbout(currentRules.text, words),
                  part: partAbout(currentRules.text, words),
                  works: said[id] === "works",
                },
              ]
            : [];
        })
      : [];
    const unansweredTopics = new Set(notAsked(stay, quiz?.questions ?? [], topics).map((topic) => topic.id));
    const unasked = topicRules.filter((topic) => unansweredTopics.has(topic.id));
    // Whoever arrives outside check-in hours stays in sight, whatever was asked: some houses have to agree first, and in some nobody is there.
    const outside = affirmative.find(({ id }) => topics.some((topic) => topic.id === id && topic.stay?.onlyAdds)),
      aboutOutside = outsideHours(quiz?.questions ?? [], building.checkInHours),
      knew = (question: Question) =>
        attempt!.result!.questions.some((r) => r.questionId === question.id && !isMissed(r) && !isHalf(r));
    const known = issues.filter((i) => i.place.place === "quiet"),
      arrange =
        !known.length && !outside
          ? ""
          : outside && !(aboutOutside.length && aboutOutside.every(knew))
            ? "open"
            : known.every((i) => i.works) && (!outside || said[outside.id] === "works")
              ? "works"
              : "right";
    const blank = !!attempt?.result && attempt.result.questions.every((q) => q.leftOpen);
    // Whoever sent nothing at all is asked about everything anyway.
    const unsaid =
      attempt?.submittedAt && quiz && !blank
        ? unsaidOf(stay, quiz.questions, topics, quiz.rulesText)
        : { skipped: [], unsure: [], all: false };
    const has = (place: Issue["place"]["place"]) => issues.some((i) => i.place.place === place);
    const state = !attempt?.submittedAt
      ? "none"
      : help.length || unasked.length || has("contact")
        ? "contact"
        : has("tell")
          ? "tell"
          : arrange
            ? "quiet"
            : arrival.arrivalDate >= today && unsaid.skipped.length + unsaid.unsure.length
              ? "ask"
              : "ok";
    const line: Line = {
      building,
      arrival,
      quiz,
      today,
      state,
      arrange,
      issues,
      topics: topicRules,
      unasked,
      unsaid,
      arrivalQuestions: aboutOutside,
      help,
      settled: !!actions.settledAt,
      actions,
      blank,
      rulesOnly: !quiz || (quizPaused && !attempt),
      page: currentRules.text,
      // Skip irrelevant lines in ordinary advice without losing other corrections.
      adviceRules: house.updates
        ?.get(arrival.id)
        ?.changes.filter((c) => !c.pending && (c.excluded.length || c.currentAudience === "metadata"))
        .map((c) => c.after)
        .filter(Boolean),
    };
    const row: DeskRow = {
      arrival,
      attempt,
      quiz,
      state,
      arrange,
      issues,
      unasked,
      unsaid,
      help,
      blank,
      message: deskMessage(line),
      messageState: "none",
      updates: house.updates?.get(arrival.id),
      quizPaused,
      stay: Object.values(stay ?? {})
        .filter((s) => isYes(s.answer))
        .map((s) => s.says),
      actions: { ...actions, initials: actions.settledBy || actions.sentBy },
      rules: {
        changed: !!attempt && quiz!.rulesHash !== currentRules.hash,
        unreadSince: currentRules.cached ? (currentRules.failedSince ?? null) : null,
        readAt: currentRules.recordedAt,
        updatesHeld: currentRules.confirmed === false,
      },
    };
    if (row.updates?.changes.some(isDue)) {
      const written = row.updates.history.some((entry) => !entry.undoneAt && entry.kind === "message");
      row.message =
        attempt?.submittedAt && !written && row.message
          ? deskMessage({
              ...line,
              arrangementCheck: checksArrangement(row, row.updates.changes),
              advice: changeParagraphs(row.updates.changes),
              adviceRules: [
                ...(line.adviceRules ?? []),
                ...row.updates.changes
                  .filter(isDue)
                  .map((change) => change.after)
                  .filter(Boolean),
              ],
            })
          : updateMessage(row, row.updates.changes, today);
    }
    if (row.updates) {
      const waiting = row.updates.changes.filter((c) => c.pending);
      const due = row.updates.changes.some(isDue);
      if (!due && row.actions.messageSentAt && row.actions.outcome !== "reopened") row.message = "";
      // A wording-only edit still belongs in a first correction. Never substitute
      // an update-only draft for a first message containing an undecided line.
      const draft = ruleKey(row.message);
      if (waiting.some((c) => c.unit.after && c.unit.after.split("\n").some((key) => draft.includes(key))))
        row.message = due && row.actions.messageSentAt ? updateMessage(row, row.updates.changes, today) : "";
      if (!row.message && waiting.length) row.messageState = "held";
    }
    if (row.message) row.messageState = "ready";
    return row;
  });
}

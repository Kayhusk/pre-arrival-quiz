import { AppError, config, getBuilding } from "./config.ts";
import { ruleEvidence, onPage, inReadingOrder } from "./evidence.ts";
import { correction, guestMessage } from "./message.ts";
import { wholeRules } from "./whole-rule.ts";
import { appliesTo, isYes, notAsked, outsideHours, stayQuestions, topicsOf } from "./stay.ts";
import { partAbout, rulesAbout } from "./rules-page.ts";
import { isHalf, isMissed, placeOf, riskOf } from "./triage.ts";
import { arrivalDay, dayInZone } from "./dates.ts";
import { demoArrival } from "./demo-date.ts";
import { topicInSentence } from "./subjects.ts";
import { t } from "./text.ts";
import type { DeskRow, Issue, Question, Quiz } from "./model.ts";
import type { Store } from "./store.ts";
import { deskQuery, type DeskRecord } from "./store-queries.ts";

export async function desk(this: Store, buildingId: string, today?: string): Promise<DeskRow[]> {
  const building = getBuilding(buildingId),
    { topics } = config;
  // A house without a checked quiz still has guests.
  const currentQuiz = await this.currentQuiz(buildingId).catch((error) => {
    if (error instanceof AppError && error.code === "quiz_unavailable") return null;
    throw error;
  });
  const currentRules = await this.rules(buildingId),
    stands = onPage(currentRules.text),
    named = stayQuestions(topics, currentRules.text);
  const quizPaused = currentQuiz?.rulesHash !== currentRules.hash;
  const rows = (await this.db.query<DeskRecord>(deskQuery, [buildingId])).rows;
  // Many guests, few quizzes: each version is fetched once.
  const quizzes = new Map(currentQuiz ? [[currentQuiz.id, currentQuiz]] : []);
  const others = [
    ...new Set(rows.flatMap((r) => (r.attempt && !quizzes.has(r.attempt.quizId) ? [r.attempt.quizId] : []))),
  ];
  if (others.length)
    for (const { definition } of (
      await this.db.query<{ definition: Quiz }>("SELECT definition FROM quiz_versions WHERE id=ANY($1::text[])", [
        others,
      ])
    ).rows)
      quizzes.set(definition.id, definition);
  const date = today ?? dayInZone(building.timeZone, this.now());
  // Marks on a sample guest count on the day they were made, or the sample desk is empty after one visitor.
  const isToday = (at: string | null) => at !== null && dayInZone(building.timeZone, new Date(at)) === date;
  // What a guest said about the trip reaches the desk together with the answers, not before.
  return rows.map(({ arrival: stored, attempt, actions, replies }) => {
    const arrival = demoArrival(stored, this.now()),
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
        const gone = ruleEvidence(question, result).filter((q) => !stands(q)),
          applies = appliesTo(question, stay, topics),
          works = about.some((id) => said[id] === "works");
        const place = about.some((id) => said[id] === "help")
          ? ({ place: "contact", reason: "help" } as const)
          : placeOf({
              question,
              result,
              applies,
              reply: works ? "works" : null,
              changed: gone.length > 0,
              brings:
                question.applicability?.kind !== "outside-checkin" &&
                about.some(
                  (id) =>
                    isYes(stay?.[id]?.answer) &&
                    topics.some((topic) => topic.id === id && topic.stay && !topic.stay.onlyAdds),
                ),
            });
        const says = (
          isMissed(result) || isHalf(result)
            ? correction(question, result, currentRules.text)
            : wholeRules(currentRules.text, question.quotes)
        ).filter(stands);
        return { question, result, gone, knew: !isMissed(result) && !isHalf(result), applies, place, works, says };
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
    const has = (place: Issue["place"]["place"]) => issues.some((i) => i.place.place === place);
    const state = !attempt?.submittedAt
      ? "none"
      : help.length || unasked.length || has("contact")
        ? "contact"
        : has("tell")
          ? "tell"
          : arrange
            ? "quiet"
            : "ok";
    const blank = !!attempt?.result && attempt.result.questions.every((q) => q.leftOpen);
    const arriving = arrivalDay(arrival.arrivalDate, date),
      past = arrival.arrivalDate < date,
      hello = t("message.hello", { name: arrival.guestName, desk: building.desk, building: building.name }),
      rules = `/rules/${buildingId}`;
    let message = "";
    if (state === "none") {
      const rulesOnly = !quiz || (quizPaused && !attempt);
      message =
        past || rulesOnly
          ? `${hello} ${t(past ? "message.rules.past" : "message.rules")} ${rules}\n\n${t("message.reply")}`
          : `${hello} ${t("message.quiz", { n: quiz.questions.length, arriving })} /guest/${arrival.token}`;
    } else if (state === "contact" || state === "tell" || state === "quiet") {
      const missed = issues
        .filter((i) => !i.knew && i.applies !== "no")
        .map((i) => ({
          question: i.question,
          result: i.result,
          works: i.works,
          arrange: i.question.beforeArrival ?? true,
          risk: riskOf(i.question, i.applies),
        }));
      message = guestMessage({
        hello,
        arriving,
        past,
        rules,
        missed,
        unasked,
        topics: topicRules,
        arrivalRules: aboutOutside.length
          ? wholeRules(
              currentRules.text,
              aboutOutside.flatMap((q) => q.quotes),
            ).filter(stands)
          : null,
        help: help.map((id) => id && topicInSentence(id)),
        tell: state === "tell" && !arrange,
        blank,
        page: currentRules.text,
        stands,
      });
    }
    return {
      arrival,
      attempt,
      quiz,
      state,
      arrange,
      issues,
      unasked,
      help,
      blank,
      message,
      quizPaused,
      stay: Object.values(stay ?? {})
        .filter((s) => isYes(s.answer))
        .map((s) => s.says),
      actions: { ...actions, initials: actions.settledBy || actions.sentBy },
      rules: {
        changed: !!attempt && quiz!.rulesHash !== currentRules.hash,
        unreadSince: currentRules.cached ? (currentRules.failedSince ?? null) : null,
        readAt: currentRules.recordedAt,
      },
    };
  });
}

const closing = ["arranged", "not_about"];
export async function mark(
  this: Store,
  arrivalId: string,
  attemptId: string | null,
  action: string,
  initials: string,
  expectedRevision: number,
) {
  if (!["sent", "undo", ...closing].includes(action))
    throw new AppError(400, "invalid_action", "Choose sent, arranged, not_about or undo.");
  if (typeof initials !== "string" || !/^[\p{L}0-9 .-]{0,20}$/u.test(initials.trim()))
    throw new AppError(400, "invalid_initials", "Initials are optional, up to 20 characters.");
  if (attemptId !== null && typeof attemptId !== "string")
    throw new AppError(400, "missing_attempt", "Include attemptId, or null for a guest who has not sent answers.");
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
    throw new AppError(400, "missing_action_revision", "Include the desk revision shown on this row.");
  await this.db.transaction(async (tx) => {
    if (!(await tx.query("SELECT id FROM arrivals WHERE id=$1 FOR UPDATE", [arrivalId])).rows.length)
      throw new AppError(404, "arrival_not_found", "That arrival is not available.");
    const latest = (
      await tx.query<{ id: string; submitted_at: string | null }>(
        "SELECT id,submitted_at FROM attempts WHERE arrival_id=$1 ORDER BY number DESC LIMIT 1",
        [arrivalId],
      )
    ).rows[0];
    const expected = latest?.submitted_at ? latest.id : null;
    if (expected !== attemptId)
      throw new AppError(409, "new_attempt", "There are new answers. Reload this line before marking it.");
    const at = [arrivalId, expected ?? "no-quiz"];
    await tx.query("INSERT INTO desk_actions(arrival_id,context) VALUES ($1,$2) ON CONFLICT DO NOTHING", at);
    const current = (
      await tx.query<{ revision: number; last_action: string }>(
        "SELECT revision,last_action FROM desk_actions WHERE arrival_id=$1 AND context=$2",
        at,
      )
    ).rows[0];
    // The same press twice, on a bad connection for example: it is done already.
    if (current.revision === expectedRevision + 1 && current.last_action === action) return;
    if (current.revision !== expectedRevision)
      throw new AppError(409, "desk_changed", "This desk line has changed. Reload it before changing its state.");
    if (action === "undo")
      await tx.query(
        `UPDATE desk_actions SET message_sent_at=CASE WHEN settled_at IS NOT NULL THEN message_sent_at ELSE NULL END,sent_by=CASE WHEN settled_at IS NOT NULL THEN sent_by ELSE '' END,settled_at=NULL,settled_by='',outcome='' WHERE arrival_id=$1 AND context=$2`,
        at,
      );
    if (action === "sent")
      await tx.query("UPDATE desk_actions SET message_sent_at=$4,sent_by=$3 WHERE arrival_id=$1 AND context=$2", [
        ...at,
        initials.trim(),
        this.now().toISOString(),
      ]);
    if (closing.includes(action))
      await tx.query(
        "UPDATE desk_actions SET settled_at=$5,settled_by=$3,outcome=$4 WHERE arrival_id=$1 AND context=$2",
        [...at, initials.trim(), action, this.now().toISOString()],
      );
    await tx.query("UPDATE desk_actions SET revision=revision+1,last_action=$3 WHERE arrival_id=$1 AND context=$2", [
      ...at,
      action,
    ]);
  });
}

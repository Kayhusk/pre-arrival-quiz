import { subjectImage } from "./subjects.ts";
import { config, getBuilding } from "./config.ts";
import { pageRules, ruleChanges, ruleKey, isDue } from "./rule-changes.ts";
import { changeHeading, changeLabel, changeSource, changeText } from "./store-updates.ts";
import { t } from "./text.ts";
import { onPage, inReadingOrder } from "./evidence.ts";
import { correction } from "./message.ts";
import { wholeRules } from "./whole-rule.ts";
import { appliesTo, isYes, outsideHours, stayQuestions, topicsOf } from "./stay.ts";
import { isHalf, isMissed } from "./triage.ts";
import type { StayAnswer, Topic } from "./stay.ts";
import type { Reply } from "./triage.ts";
import { partAbout, partsNotTold, rulesLeft } from "./rules-page.ts";
import { isOpen } from "./model.ts";
import type { Arrival, Attempt, Question, Quiz } from "./model.ts";
import { requestId } from "./idempotency.ts";
import { arrivalDay, dayInZone } from "./dates.ts";
import { h, clean, hidden, quote, root, layout, sentenceStart } from "./view-common.ts";

const list = (texts: string[]) => texts.map((text) => `“${text}”`).join(", ");
const rulesLink = (arrival: Arrival) => `/rules/${h(arrival.buildingId)}?guest=${encodeURIComponent(arrival.token)}`;
const postcard = (arrival: Arrival) => {
  const b = getBuilding(arrival.buildingId);
  return `<div class="house" aria-hidden="true"><img src="/${h(b.art || "street.svg")}" alt="" width="480" height="188"></div><h1>${h(t("guest.start.title"))} <em>${h(b.name)}</em></h1>`;
};
const whom = (arrival: Arrival, today: string) =>
  h(
    arrival.arrivalDate < today
      ? t("guest.start.for.past", { name: arrival.guestName })
      : t("guest.start.for", { name: arrival.guestName, day: arrivalDay(arrival.arrivalDate, today) }),
  );

export function start(
  arrival: Arrival,
  quiz: Quiz,
  attempt: Attempt | null,
  now = new Date(),
  rulesText = quiz.rulesText,
) {
  const b = getBuilding(arrival.buildingId),
    today = dayInZone(b.timeZone, now);
  return layout(
    b.name,
    `${postcard(arrival)}
    <p class="rule">${whom(arrival, today)}${b.intro && onPage(rulesText)(b.intro) ? ` <br>${clean(b.intro)}` : ""}</p>
    <p>${h(t("guest.start.what", { n: quiz.questions.length, desk: sentenceStart(b.desk) }))}</p>
    <p>${h(t("guest.start.unsure"))}</p>
    <p class="quiet small">${h(t("guest.start.score"))}</p>
    <form method="post" action="/guest/${h(arrival.token)}/start"><button class="main">${h(t(attempt ? "guest.start.resume" : "guest.start.button"))}</button></form>
    <p><a class="rules-link" href="${rulesLink(arrival)}">${h(t("guest.start.rules"))}</a></p>
    <p class="quiet small">${h(t("guest.start.who"))}</p>`,
  );
}

/** For somebody who can't start: the page has changed since the questions were checked, or there are none yet. */
export function waitingPage(arrival: Arrival, now = new Date()) {
  const b = getBuilding(arrival.buildingId);
  return layout(
    b.name,
    `${postcard(arrival)}
    <p class="rule">${whom(arrival, dayInZone(b.timeZone, now))}</p>
    <p>${h(t("guest.wait"))}</p>
    <a class="button main" href="${rulesLink(arrival)}">${h(t("guest.done.rules"))}</a>
    <p class="quiet small">${h(t("guest.wait.reply"))}</p>`,
  );
}

/** A few facts about the trip, before the first question. Every one of them can be left out. */
export function stayPage(arrival: Arrival, attempt: Attempt, quiz: Quiz, { elsewhere = false, back = "" } = {}) {
  const choices = (topic: Topic): [StayAnswer, string][] => [
    ["no", t("guest.stay.no")],
    ["yes", topic.stay!.more?.one ?? t("guest.stay.yes")],
    ...(topic.stay!.more ? [["more", topic.stay!.more.more] as [StayAnswer, string]] : []),
    ["unsure", t("guest.stay.unsure")],
  ];
  /** Nobody can say whether they arrive outside check-in hours without the hours. Only what stands on the page is shown. */
  const hours = (getBuilding(arrival.buildingId).checkInHours ?? []).filter(onPage(quiz.rulesText));
  return layout(
    `${t("guest.stay.title")} · ${getBuilding(arrival.buildingId).name}`,
    `
    <h1>${h(t("guest.stay.title"))}</h1>
    <p class="quiet">${h(t("guest.stay.text", { desk: getBuilding(arrival.buildingId).desk }))}</p>
    ${elsewhere ? `<p class="notice" role="status">${h(t("guest.elsewhere"))}</p>` : ""}
    <form method="post" action="${root(arrival.token, attempt.id)}/stay">
      ${hidden("revision", attempt.revision)}${back ? hidden("back", back) : ""}
      ${stayQuestions(config.topics, quiz.rulesText)
        .map(
          (topic) =>
            `<fieldset class="trip"><legend>${h(topic.stay!.ask)}</legend>${topic.stay!.onlyAdds ? hours.map((rule) => `<p class="quiet">${clean(rule)}</p>`).join("") : ""}<div class="${topic.stay!.more ? "four" : ""}">${choices(
              topic,
            )
              .map(
                ([value, label]) =>
                  `<label><input type="radio" name="stay-${h(topic.id)}" value="${value}"${attempt.stay?.[topic.id]?.answer === value ? " checked" : ""}><span>${h(label)}</span></label>`,
              )
              .join("")}</div></fieldset>`,
        )
        .join("")}
      <button class="main">${h(t("guest.stay.next"))}</button>
    </form>`,
  );
}

export function questionPage(
  arrival: Arrival,
  attempt: Attempt,
  quiz: Quiz,
  index: number,
  { elsewhere = false, onlyOpen = false } = {},
) {
  const question = quiz.questions[index],
    answer = attempt.answers[question.id],
    one = question.pick === "one";
  const progress = t("guest.q.progress", { k: index + 1, n: quiz.questions.length });
  const option = (name: string, value: string, checked: boolean, text: string, kind = "") =>
    `<label class="option${kind}"><input type="${one ? "radio" : "checkbox"}" name="${name}" value="${h(value)}"${checked ? " checked" : ""}><span>${h(text)}</span></label>`;
  return layout(
    `${progress} · ${getBuilding(arrival.buildingId).name}`,
    `
    <ul class="windows" aria-hidden="true">${quiz.questions.map((q, i) => `<li class="${isOpen(attempt, q.id) ? "" : "lit"} ${i === index ? "here" : ""}"></li>`).join("")}</ul>
    <p class="count">${subjectImage(question, 32)}${h(progress)}</p>
    ${elsewhere ? `<p class="notice" role="status">${h(t("guest.elsewhere"))}</p>` : ""}
    <form method="post" action="${root(arrival.token, attempt.id)}/answer">
      ${hidden("revision", attempt.revision)}${hidden("questionId", question.id)}${hidden("index", index)}${onlyOpen ? hidden("open", "1") : ""}
      <fieldset${one ? "" : ' aria-describedby="how"'}>
        <legend><h1>${h(question.prompt)}</h1></legend>
        ${one ? "" : `<p id="how" class="quiet">${h(t("guest.q.several"))}</p>`}
        <div class="options">${question.options.map((o) => option("optionIds", o.id, !!answer?.optionIds.includes(o.id), o.text)).join("")}</div>
        ${option(one ? "optionIds" : "notSure", one ? notSure : "1", !!answer?.unsure, t("guest.q.unsure"), " unsure")}
      </fieldset>
      <div class="steps">
        <button class="main" name="go" value="next">${h(t("guest.q.next"))}</button>
        ${index ? `<button class="plain" name="go" value="back">${h(t("guest.q.back"))}</button>` : ""}
      </div>
    </form>`,
  );
}
/** In a "Pick one" question "I'm not sure" is one of the round buttons, so it can't be ticked together with an answer. */
export const notSure = "not-sure";

/** The page before sending: what is still open, or that nothing is. */
export function checkPage(arrival: Arrival, attempt: Attempt, quiz: Quiz, elsewhere = false) {
  const open = quiz.questions.filter((q) => isOpen(attempt, q.id)),
    first = quiz.questions.indexOf(open[0]),
    path = root(arrival.token, attempt.id);
  const title = !open.length
    ? t("guest.open.title.none")
    : open.length === 1
      ? t("guest.open.title.one")
      : t("guest.open.title.many", { m: open.length });
  return layout(
    t("guest.open.tab"),
    `
    <h1>${h(title)}</h1>
    ${elsewhere ? `<p class="notice" role="status">${h(t("guest.open.changed"))}</p>` : ""}
    ${open.length ? `<ul class="open-list">${open.map((q) => `<li>${h(q.prompt)}</li>`).join("")}</ul><a class="button main" href="${path}?q=${first}&amp;open=1">${h(t(open.length === 1 ? "guest.open.answer" : "guest.open.answer.many"))}</a>` : ""}
    <p class="quiet small">${h(t("guest.open.note"))}</p>
    <form method="post" action="${path}/submit">${hidden("revision", attempt.revision)}${hidden("confirmUnanswered", "1")}<button${open.length ? "" : ' class="main"'}>${h(t(!open.length ? "guest.open.send" : open.length === 1 ? "guest.open.anyway.one" : "guest.open.anyway"))}</button></form>
    <nav class="again">${open.length ? "" : `<a class="rules-link" href="${path}?q=0">${h(t("guest.open.again"))}</a>`}${stayQuestions(config.topics, quiz.rulesText).length ? `<a class="rules-link" href="${path}/stay?back=check">${h(t("guest.open.stay"))}</a>` : ""}</nav>`,
  );
}

export function resultPage(
  arrival: Arrival,
  attempt: Attempt,
  quiz: Quiz,
  current: Pick<Quiz, "rulesText">,
  late = false,
  _now = new Date(),
  replies: Record<string, Reply> = {},
  decisions: import("./rule-changes.ts").RuleDecision[] = [],
) {
  const b = getBuilding(arrival.buildingId),
    desk = sentenceStart(b.desk),
    link = rulesLink(arrival),
    path = root(arrival.token, attempt.id),
    { topics } = config;
  const currentWords = pageRules(current.rulesText)
    .map((rule) => ruleKey(rule.text))
    .join(" ");
  const stands = (rule: string) => currentWords.includes(ruleKey(rule)),
    stay = attempt.stay ?? {};
  const allChanges = ruleChanges(quiz.rulesText, current.rulesText, attempt.stay, decisions, true);
  // The guest can already read today's published text. A pending decision
  // controls outgoing messages and cannot establish that a rule stopped applying.
  const changes = allChanges.filter((change) => (change.pending ? !!change.unit.after : isDue(change)));
  const related = (rule: string, before: string) =>
    before && (ruleKey(before).includes(ruleKey(rule)) || ruleKey(rule).includes(ruleKey(before)));
  const currentEvidence = (rule: string) =>
    stands(rule)
      ? [rule]
      : allChanges
          .filter(
            (change) =>
              (change.decision?.audience === "unchanged" || change.decision?.audience === "nobody") &&
              change.after &&
              related(rule, change.before),
          )
          .map((change) => change.after);
  const results = new Map(attempt.result!.questions.map((r) => [r.questionId, r])),
    of = (q: Question) => results.get(q.id)!;
  const right = (q: Question) => !isMissed(of(q)) && !isHalf(of(q)),
    concerns = (q: Question) => appliesTo(q, attempt.stay, topics) !== "no";
  const texts = (q: Question, ids: string[]) => list(q.options.filter((o) => ids.includes(o.id)).map((o) => o.text));
  /** What the guest thought, then what holds here. The same two lines the desk sees. */
  const thought = (q: Question) => {
    const r = of(q);
    return right(q)
      ? ""
      : `<p class="${isHalf(r) ? "half" : "belief"}">${h(r.unsure ? t("guest.done.unsure") : r.leftOpen ? t("guest.done.skipped") : r.wrongOptionIds.length ? t("guest.done.picked", { options: texts(q, r.wrongOptionIds) }) : t("guest.done.half", { options: texts(q, r.missedOptionIds) }))}</p>`;
  };
  const told = (q: Question) =>
    right(q) ? wholeRules(quiz.rulesText, q.quotes) : correction(q, of(q), quiz.rulesText);
  const holds = (rules: string[]) => {
    const moved = (rule: string) => changes.some((change) => related(rule, change.before));
    if (rules.some(moved))
      return `${rules
        .filter((rule) => !moved(rule))
        .flatMap(currentEvidence)
        .map(quote)
        .join("")}<p><a href="#house-rule-updates">${h(t("guest.updates.see"))}</a></p>`;
    return [...new Set(rules.flatMap(currentEvidence))].map(quote).join("");
  };
  /** Several rules under one heading. Two picks that the same sentence says no to stand together above it. What the guest has read further up (`read`) isn't repeated. */
  const answers = (questions: Question[], read: string[] = []) => {
    const blocks: { thoughts: string[]; rules: string[] }[] = [];
    for (const q of questions) {
      const rules = told(q).filter((rule) => !read.includes(rule)),
        same = rules.length ? blocks.find((block) => rules.every((rule) => block.rules.includes(rule))) : undefined;
      if (!rules.length && right(q)) continue;
      if (same) same.thoughts.push(thought(q));
      else
        blocks.push({
          thoughts: [thought(q)],
          rules: rules.filter((rule) => !blocks.some((block) => block.rules.includes(rule))),
        });
    }
    return blocks.map((block) => `<div class="block">${block.thoughts.join("")}${holds(block.rules)}</div>`).join("");
  };
  const cards = (questions: Question[]) =>
    [...new Set(questions.map((q) => q.condition))]
      .map(
        (about) =>
          `<article class="answer"><h3>${h(about)}</h3>${answers(questions.filter((q) => q.condition === about))}</article>`,
      )
      .join("");

  /** Every button is a form with its own key, so that the browser's Back can still lead to the other one. */
  const press = (topic: string, value: string, label: string, style = "") =>
    `<form method="post" action="${path}/reply">${hidden("topic", topic)}${hidden("requestId", requestId())}<button${style && ` class="${style}"`} name="reply" value="${value}">${h(label)}</button></form>`;
  const reply = (...parts: string[]) => `<div class="reply">${parts.join("")}</div>`;
  /** What the guest got wrong comes before everything else: first what they told us about, then what has to happen before they arrive. */
  const missed = quiz.questions.filter((q) => !right(q) && concerns(q));
  const rank = (q: Question) => (appliesTo(q, attempt.stay, topics) === "yes" ? 0 : q.beforeArrival ? 1 : 2),
    mistakes = [0, 1, 2].flatMap((n) =>
      inReadingOrder(
        quiz,
        missed.filter((q) => rank(q) === n),
      ),
    );
  /** The questions a topic's card answers for. A question about two topics belongs to the first one. */
  const placed = new Set<Question>();
  const asked = Object.entries(stay)
    .filter(([, said]) => said.answer !== "no")
    .map(([id, said]) => {
      const about = inReadingOrder(
        quiz,
        quiz.questions.filter(
          (q) =>
            !placed.has(q) &&
            topicsOf(q, topics).includes(id) &&
            (!right(q) || (isYes(said.answer) && q.beforeArrival)) &&
            appliesTo(q, attempt.stay, topics) === (isYes(said.answer) ? "yes" : "maybe"),
        ),
      );
      about.forEach((q) => placed.add(q));
      return { id, said, about };
    });
  /** Is everything the guest missed about one thing they told us, it stays together in that card, and the card comes first. */
  const only = missed.length ? asked.find(({ about }) => missed.every((q) => about.includes(q))) : undefined;
  if (only) asked.sort((a, c) => Number(c === only) - Number(a === only));
  const above = only ? [] : missed.flatMap(told);
  const toldHere = [...missed, ...placed].flatMap(told).flatMap(currentEvidence);
  /** Then what the guest told us about: every other rule of the house on it, whatever we asked, and whether it works for this guest. */
  const mine = asked
    .map((topicAsked) => {
      const { id, said, about } = topicAsked,
        missedHere = topicAsked === only ? about.filter((q) => !right(q)) : [];
      const topic = topics.find((topic) => topic.id === id),
        words = topic?.words ?? [id],
        known = quiz.questions.some((q) => topicsOf(q, topics).includes(id)),
        // Whoever arrives early or late and was asked about exactly that needs no check-out rules on top.
        more =
          isYes(said.answer) && !(topic?.stay?.onlyAdds && outsideHours(quiz.questions, b.checkInHours).length)
            ? rulesLeft(current.rulesText, words, [
                ...toldHere,
                ...changes.map((change) => change.after).filter(Boolean),
              ])
            : [];
      // Somebody who isn't sure yet only gets a card if there is a question to go back to.
      if (!about.length && !more.length && (!isYes(said.answer) || known)) return "";
      toldHere.push(...more);
      const answered = replies[id],
        arrange = about.some((q) => q.beforeArrival),
        knew = answers([...missedHere, ...about.filter(right)], above);
      const label = about.length ? "guest.done.also" : known ? "guest.done.says" : "guest.done.unasked.topic";
      const also = more.length
        ? `<div class="block also"><p class="quiet">${h(t(label))}</p>${more.map(quote).join("")}</div>`
        : "";
      const rest = about.length
        ? `<p>${h(t("guest.done.above"))}</p>`
        : `<p>${h(t("guest.done.unasked.topic"))} <a href="${link}#${partAbout(current.rulesText, words)}">${h(t("guest.done.unasked.link"))}</a></p>`;
      return `<section class="topic" id="topic-${h(id)}"><h3>${h(said.says)}</h3>
      ${knew + also || rest}
      ${
        answered
          ? reply(
              `<p role="status">${h(t(answered === "help" ? "guest.reply.help.said" : arrange ? "guest.reply.works.arrange" : "guest.reply.works.said", { desk }))}</p>`,
              press(id, "", t("guest.reply.change"), "plain"),
            )
          : `<p class="ask">${h(t("guest.reply.ask"))}</p>${reply(press(id, "works", t("guest.reply.works")), press(id, "help", t("guest.reply.help")))}`
      }</section>`;
    })
    .join("");

  // The page never promises more than it told: every heading with a rule that no question carried is named.
  const parts = partsNotTold(current.rulesText, [
    ...quiz.questions.flatMap((q) => [...(q.contextQuotes ?? []), ...q.quotes]),
    ...toldHere,
  ]);
  const links = (label: "guest.done.unasked.all" | "guest.done.unasked.some", some: typeof parts) => {
    const items = `<ul class="parts">${some.map((p) => `<li><a href="${link}#${p.id}">${h(p.title)}</a></li>`).join("")}</ul>`;
    return !some.length
      ? ""
      : some.length > config.partsShown
        ? `<details><summary>${h(t(label))} ${h(t("guest.done.unasked.many", { x: some.length }))}</summary>${items}</details>`
        : `<p>${h(t(label))}</p>${items}`;
  };
  const ask =
    replies[""] === "help"
      ? reply(`<p role="status">${h(t("guest.ask.said", { desk }))}</p>`, press("", "", t("guest.ask.undo"), "plain"))
      : `<p>${h(t("guest.ask.text", { desk: b.desk }))}</p>${reply(press("", "help", t("guest.ask.button")))}`;
  const all = quiz.questions
    .map(
      (q) =>
        `<li><h3>${h(q.prompt)}</h3>${concerns(q) ? "" : `<p class="quiet">${h(t("guest.done.no"))}</p>`}${thought(q)}<ul class="picks">${q.options
          .filter((o) => q.correctOptionIds.includes(o.id))
          .map(
            (o) =>
              `<li><strong>${h(t("guest.opt.right"))}${attempt.answers[q.id]?.optionIds.includes(o.id) ? `, ${h(t("guest.opt.picked"))}` : ""}</strong> ${h(o.text)}</li>`,
          )
          .join("")}</ul></li>`,
    )
    .join("");
  const updateText = (change: (typeof changes)[number]) => {
    const piece = (text: string) => `<blockquote class="rule">${h(text).replaceAll("\n", "<br>")}</blockquote>`;
    if (change.pending) return piece(change.after);
    if (!change.unit.after) return `<p>${h(changeText(change, false)).replaceAll("\n", "<br>")}</p>`;
    const label = change.wordingOnly
      ? "updates.wording.current"
      : change.before
        ? "guest.updates.changed"
        : "guest.updates.new";
    const earlier =
      change.before && !(change.wordingOnly && !change.unit.before)
        ? `<details><summary>${h(t(change.wordingOnly ? "updates.wording.earlier" : "guest.updates.before"))}</summary>${piece(change.before)}</details>`
        : "";
    return `<p>${h(t(label))}</p>${piece(change.after)}${earlier}`;
  };
  const news = changes.length
    ? `<section class="section" id="house-rule-updates"><h2>${h(t("guest.updates.title"))}</h2>${changes.map((change) => `<article><h3>${h(change.pending ? changeHeading(change) : changeLabel(change))}</h3>${updateText(change)}${changeSource(change) ? `<p class="quiet small">${h(changeSource(change))}</p>` : ""}</article>`).join("")}<a href="${link}">${h(t("guest.updates.read"))}</a></section>`
    : "";
  return layout(
    t("guest.done.tab"),
    `
    <h1>${h(t("guest.done.title", { name: arrival.guestName }))}</h1>
    <p class="quiet">${h(t("guest.done.sent", { desk }))}</p>
    ${late ? `<p class="notice" role="status">${h(t("guest.done.late", { desk: b.desk }))}</p>` : ""}${news}
    ${quiz.questions.every(right) ? `<p>${h(t("guest.done.allright"))}</p>` : ""}
    ${mistakes.length && !only ? `<section class="section"><h2>${h(t("guest.done.missed"))}</h2>${cards(mistakes)}</section>` : ""}
    ${mine ? `<section class="section"><h2>${h(t("guest.done.before"))}</h2>${mine}</section>` : ""}
    <section class="section">${parts.length ? `<h2>${h(t("guest.done.unasked"))}</h2>` : ""}${links(
      "guest.done.unasked.all",
      parts.filter((p) => !p.some),
    )}${links(
      "guest.done.unasked.some",
      parts.filter((p) => p.some),
    )}<a class="rules-link" href="${link}">${h(t("guest.done.rules"))}</a></section>
    <section class="section" id="topic-"><h2>${h(t("guest.ask.title"))}</h2>${b.deskContact ? `<a class="button" href="${h(b.deskContact)}">${h(t("guest.ask.call", { desk: b.desk }))}</a>` : ""}${ask}</section>
    ${current.rulesText !== quiz.rulesText ? `<p class="quiet">${h(t("guest.done.oldquiz"))}</p>` : ""}<details class="all"><summary>${h(t("guest.done.all"))}</summary><ol>${all}</ol></details>
    <p class="score">${h(t("guest.done.knew", { r: quiz.questions.filter(right).length, n: quiz.questions.length }))} ${h(t("guest.done.points", { s: attempt.result!.finalScore.toFixed(1), max: Number(quiz.settingsSnapshot?.maxPoints ?? config.maxPoints) }))}</p>`,
  );
}

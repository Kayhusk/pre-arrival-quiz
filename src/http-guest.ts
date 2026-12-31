import type { IncomingMessage, ServerResponse } from "node:http";
import { AppError, config, getBuilding } from "./config.ts";
import { guestQuiz } from "./quizzes.ts";
import type { Store } from "./store.ts";
import { normalizeAnswer } from "./scoring.ts";
import { stayQuestions } from "./stay.ts";
import { isOpen } from "./model.ts";
import type { Arrival, Attempt, Question, Quiz } from "./model.ts";
import { checkPage, notSure, questionPage, resultPage, start, stayPage, waitingPage } from "./guest-views.ts";
import { rulesPage } from "./rules-view.ts";
import { once, onceIfAsked } from "./once.ts";
import { json, html, redirect, revision, formBody, objectBody } from "./http-common.ts";
import { becauseOf } from "./request-log.ts";
import { confirmStay } from "./store-attempts.ts";
import { audienceDecisions, savedRules } from "./store-updates.ts";

/** Where "Go on" leads: the trip questions, the first question not seen yet, the first one left open, then the page before sending. */
function goOn(quiz: Quiz, attempt: Attempt): string {
  if (!attempt.stay && stayQuestions(config.topics, quiz.rulesText).length) return "/stay";
  const unseen = quiz.questions.findIndex((q) => !attempt.answers[q.id]);
  if (unseen >= 0) return `?q=${unseen}`;
  const open = quiz.questions.findIndex((q) => isOpen(attempt, q.id));
  return open >= 0 ? `?q=${open}&open=1` : "/check";
}
/** There is no quiz to start at the moment. That is no fault of the guest's, so it gets a page of its own. */
const notNow = (error: unknown) =>
  error instanceof AppError && ["rules_changed", "quiz_unavailable"].includes(error.code);
const isStale = (error: unknown) => error instanceof AppError && error.code === "stale_revision";

export async function guestRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  store: Store,
  _origin = "",
): Promise<boolean> {
  const path = url.pathname,
    method = req.method === "HEAD" ? "GET" : req.method,
    note = url.searchParams.get("note");
  let match = /^\/rules\/([^/]+)$/.exec(path);
  if (method === "GET" && match) {
    const b = getBuilding(match[1]),
      token = url.searchParams.get("guest"),
      arrival = token ? await store.arrival(token) : null,
      rules = await store.rules(b.id);
    const from = url.searchParams.get("from"),
      back =
        from === "desk" ? "/desk?building=" + b.id : from === "questions" ? "/manager/quizzes?building=" + b.id : "/";
    html(
      res,
      rulesPage(
        b.id,
        rules.text,
        arrival?.buildingId === b.id ? `/guest/${arrival.token}` : back,
        rules.cached ? rules.recordedAt : null,
      ),
    );
    return true;
  }
  match = /^\/guest\/([^/]+)(\/start)?$/.exec(path);
  if (match && method === (match[2] ? "POST" : "GET")) {
    const arrival = await store.arrival(match[1]),
      home = `/guest/${arrival.token}`;
    if (match[2]) {
      await formBody(req);
      let attempt: Attempt;
      try {
        attempt = await store.start(arrival.token);
      } catch (error) {
        if (!notNow(error)) throw error;
        becauseOf(res, error);
        redirect(res, home);
        return true;
      }
      redirect(
        res,
        `${home}/attempts/${attempt.id}${attempt.submittedAt ? "" : goOn(await store.quiz(attempt.quizId), attempt)}`,
      );
      return true;
    }
    const attempt = await store.latest(arrival.id);
    if (attempt?.submittedAt) {
      redirect(res, `${home}/attempts/${attempt.id}`);
      return true;
    }
    try {
      const rules = await store.rules(arrival.buildingId);
      html(
        res,
        start(
          arrival,
          attempt ? await store.quiz(attempt.quizId) : await store.availableQuiz(arrival.buildingId, rules),
          attempt,
          store.now(),
          rules.text,
        ),
      );
    } catch (error) {
      if (!notNow(error)) throw error;
      becauseOf(res, error);
      html(res, waitingPage(arrival, store.now()));
    }
    return true;
  }
  match = /^\/guest\/([^/]+)\/attempts\/([^/]+)(?:\/(stay|answer|check|submit|reply))?$/.exec(path);
  if (!match || !["GET", "POST"].includes(method ?? "")) return false;
  const [, token, id, step] = match,
    arrival = await store.arrival(token),
    attempt = await store.attempt(token, id),
    quiz = await store.quiz(attempt.quizId),
    base = `/guest/${token}/attempts/${id}`;
  if (method === "POST") return step ? send(step) : false;
  if (step === "answer" || step === "submit" || step === "reply") return false;
  if (attempt.submittedAt) {
    if (step) redirect(res, base);
    else {
      const rulesText = (await store.rules(arrival.buildingId)).text;
      html(
        res,
        resultPage(
          arrival,
          attempt,
          quiz,
          { rulesText },
          note === "late",
          store.now(),
          await store.replies(id),
          await audienceDecisions(store.db, arrival.buildingId),
          rulesText === quiz.rulesText ? [] : await savedRules(store.db, arrival.buildingId),
        ),
      );
    }
  } else if (step === "stay")
    html(
      res,
      stayPage(arrival, attempt, quiz, {
        elsewhere: note === "elsewhere",
        back: url.searchParams.get("back") === "check" ? "check" : "",
      }),
    );
  else if (step === "check") html(res, checkPage(arrival, attempt, quiz, note === "elsewhere"));
  else if (!url.searchParams.has("q")) redirect(res, base + goOn(quiz, attempt));
  else {
    const q = Number(url.searchParams.get("q"));
    if (!quiz.questions[q]) throw new AppError(400, "invalid_question", "Choose a question in this quiz.");
    html(
      res,
      questionPage(arrival, attempt, quiz, q, {
        elsewhere: note === "elsewhere",
        onlyOpen: url.searchParams.get("open") === "1",
      }),
    );
  }
  return true;

  /** Every sent form is answered with a redirect, so the browser's Back never meets a sent form. */
  async function send(step: string): Promise<boolean> {
    const data = await formBody(req);
    if (step === "reply") {
      const topic = data.get("topic") ?? "";
      const { requestId = "", ...pressed } = Object.fromEntries(data);
      const topics = data.getAll("worksFor");
      if (topics.length) {
        await once(store, "guest", path, requestId, { ...pressed, topics }, (store) =>
          confirmStay(store, token, id, topics, data.get("reply") || null),
        );
        redirect(res, `${base}#stay-reply`);
        return true;
      }
      await once(store, "guest", path, requestId, pressed, (store) =>
        store.reply(token, id, topic, data.get("reply") || null),
      );
      redirect(res, `${base}#topic-${encodeURIComponent(topic)}`);
      return true;
    }
    if (attempt.submittedAt) {
      redirect(res, `${base}?note=late`);
      return true;
    }
    if (step === "stay") {
      const back = data.get("back") === "check";
      try {
        const saved = await store.saveStay(
          token,
          id,
          revision(data.get("revision")),
          Object.fromEntries(
            [...data].filter(([name]) => name.startsWith("stay-")).map(([name, value]) => [name.slice(5), value]),
          ),
        );
        redirect(res, base + (back ? "/check" : goOn(quiz, saved)));
      } catch (error) {
        if (!isStale(error)) throw error;
        redirect(res, `${base}/stay?note=elsewhere${back ? "&back=check" : ""}`);
      }
      return true;
    }
    if (step === "submit") {
      try {
        await store.submit(token, id, revision(data.get("revision")), data.get("confirmUnanswered") === "1");
        redirect(res, base);
      } catch (error) {
        if (!isStale(error) && !(error instanceof AppError && error.code === "unanswered")) throw error;
        redirect(res, `${base}/check${isStale(error) ? "?note=elsewhere" : ""}`);
      }
      return true;
    }
    if (step !== "answer") return false;
    const index = Number(data.get("index")),
      question = quiz.questions[index],
      onlyOpen = data.get("open") === "1";
    if (!question || question.id !== data.get("questionId"))
      throw new AppError(400, "invalid_question", "That question is not in this quiz.");
    const picked = data.getAll("optionIds"),
      incoming = {
        optionIds: picked.filter((value) => value !== notSure),
        unsure: data.get("notSure") === "1" || picked.includes(notSure),
      };
    let saved = attempt;
    try {
      saved = await store.save(token, id, revision(data.get("revision")), { [question.id]: incoming });
    } catch (error) {
      if (!isStale(error)) throw error;
      // The same answer sent twice is no conflict.
      saved = await store.attempt(token, id);
      if (!sameAnswer(question, incoming, saved)) {
        redirect(res, `${base}?q=${index}&note=elsewhere${onlyOpen ? "&open=1" : ""}`);
        return true;
      }
    }
    const next =
      data.get("go") === "back"
        ? Math.max(0, index - 1)
        : onlyOpen
          ? quiz.questions.findIndex((q, i) => i > index && isOpen(saved, q.id))
          : index + 1;
    redirect(res, quiz.questions[next] ? `${base}?q=${next}${onlyOpen ? "&open=1" : ""}` : `${base}/check`);
    return true;
  }
}
function sameAnswer(question: Question, incoming: unknown, attempt: Attempt) {
  const now = attempt.answers[question.id] ?? { optionIds: [], unsure: false, leftOpen: true },
    then = normalizeAnswer(question, incoming);
  return then.unsure === now.unsure && then.leftOpen === now.leftOpen && then.optionIds.join() === now.optionIds.join();
}

/** What leaves the app is listed field by field, so nothing that is stored later goes out by accident: no prices, no judge's notes, no rejected questions. */
const guestArrival = ({ buildingId, guestName, arrivalDate }: Arrival) => ({ buildingId, guestName, arrivalDate });
const guestAttempt = ({ id, revision, answers, stay, result, startedAt, submittedAt }: Attempt) => ({
  id,
  revision,
  answers,
  stay: stay && Object.fromEntries(Object.entries(stay).map(([topic, said]) => [topic, said.answer])),
  result,
  startedAt,
  submittedAt,
});
/** Before sending: questions without the answers. Afterwards also what was right and the sentence behind it. */
function quizFor(quiz: Quiz, attempt: Attempt | null) {
  const open = {
    ...guestQuiz(quiz),
    stay: stayQuestions(config.topics, quiz.rulesText).map(({ id, stay }) => ({
      topic: id,
      ask: stay!.ask,
      answers: ["yes", ...(stay!.more ? ["more"] : []), "no", "unsure"],
    })),
  };
  if (!attempt?.submittedAt) return open;
  return {
    ...open,
    questions: open.questions.map((shown) => {
      const { correctOptionIds, quotes } = quiz.questions.find((q) => q.id === shown.id)!;
      return { ...shown, correctOptionIds, quotes };
    }),
  };
}

export async function guestApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  store: Store,
  _origin = "",
): Promise<boolean> {
  const method = req.method === "HEAD" ? "GET" : req.method,
    match = /^\/api\/guest\/([^/]+)(?:\/attempts(?:\/([^/]+)(?:\/(submit|stay|replies))?)?)?$/.exec(url.pathname);
  if (!match) return false;
  const [, token, id, step] = match;
  if (method === "GET" && !url.pathname.includes("/attempts")) {
    const arrival = await store.arrival(token),
      attempt = await store.latest(arrival.id);
    const quiz = attempt ? await store.quiz(attempt.quizId) : await store.availableQuiz(arrival.buildingId);
    json(res, {
      arrival: guestArrival(arrival),
      attempt: attempt && guestAttempt(attempt),
      quiz: quizFor(quiz, attempt),
      ...(attempt?.submittedAt ? { replies: await store.replies(attempt.id) } : {}),
    });
    return true;
  }
  if (method === "POST" && !id && url.pathname.endsWith("/attempts")) {
    const data = await objectBody(req);
    if (data.retake !== undefined && typeof data.retake !== "boolean")
      throw new AppError(400, "invalid_retake", "retake must be a boolean.");
    const attempt = await store.start(token, data.retake === true);
    json(res, { attempt: guestAttempt(attempt), quiz: quizFor(await store.quiz(attempt.quizId), attempt) }, 201);
    return true;
  }
  if (!id || method !== (step === "submit" || step === "replies" ? "POST" : step === "stay" ? "PUT" : "PATCH"))
    return false;
  const data = await objectBody(req);
  if (step === "replies") {
    json(res, {
      replies: await onceIfAsked(req, store, "guest", url.pathname, data, (store) =>
        store.reply(token, id, data.topic, data.reply),
      ),
    });
    return true;
  }
  if (data.confirmUnanswered !== undefined && typeof data.confirmUnanswered !== "boolean")
    throw new AppError(400, "invalid_confirmation", "confirmUnanswered must be a boolean.");
  const attempt =
    step === "submit"
      ? await store.submit(token, id, revision(data.revision), data.confirmUnanswered === true)
      : step === "stay"
        ? await store.saveStay(token, id, revision(data.revision), data.stay)
        : await store.save(token, id, revision(data.revision), data.answers as Record<string, unknown>);
  json(res, { attempt: guestAttempt(attempt) });
  return true;
}

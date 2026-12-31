import type { IncomingMessage, ServerResponse } from "node:http";
import { AppError, config, getBuilding } from "./config.ts";
import type { Store } from "./store.ts";
import type { DeskRow, Issue } from "./model.ts";
import { deskPage } from "./desk-view.ts";
import { once, onceIfAsked } from "./once.ts";
import { json, html, redirect, revision, formBody, objectBody, apiBuilding } from "./http-common.ts";
import { t } from "./text.ts";
import type { CopyReference } from "./store-updates.ts";
import { rememberRules } from "./store-updates.ts";
import { checkPages } from "./page-checks.ts";
import type { RuleChange } from "./rule-changes.ts";
import { readers } from "./rule-changes.ts";

function shownCopy(data: Record<string, unknown>): CopyReference {
  if (typeof data.draftId !== "string" || !data.draftId) throw new AppError(409, "desk_changed", t("updates.reload"));
  return { draftId: data.draftId };
}

/** The configured reader has its own database connection. Never call it inside once(). */
async function rulesBeforeMark(store: Store, arrivalId: string, action: string) {
  if (!["sent", "arranged"].includes(action)) return undefined;
  const arrival = (
    await store.db.query<{ building_id: string }>("SELECT building_id FROM arrivals WHERE id=$1", [arrivalId])
  ).rows[0];
  if (!arrival) throw new AppError(404, "arrival_not_found", "That arrival is not available.");
  const page = await store.rules(arrival.building_id);
  return (await rememberRules(store.db, arrival.building_id, page, store.now())) ?? null;
}

export async function deskRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  store: Store,
  origin = url.origin,
): Promise<boolean> {
  const method = req.method === "HEAD" ? "GET" : req.method;
  if (method === "GET" && url.pathname === "/desk") {
    const id = url.searchParams.get("building") ?? config.buildings[0].id;
    const desk = await store.deskWithReviews(id, undefined, origin);
    html(
      res,
      deskPage(
        id,
        desk.rows,
        origin,
        store.now(),
        {
          guest: url.searchParams.get("guest") ?? "",
          did: url.searchParams.get("did") ?? "",
          update: url.searchParams.get("update") === "1",
          review: url.searchParams.get("review") === "1",
          change: url.searchParams.get("change") ?? "",
        },
        desk.reviews,
        desk.pageChecks,
      ),
    );
    return true;
  }
  if (method === "POST" && url.pathname === "/desk/page-checks") {
    const data = await formBody(req),
      building = getBuilding(data.get("buildingId") ?? "").id;
    let ids: unknown;
    try {
      ids = JSON.parse(data.get("checkIds") ?? "");
    } catch {
      ids = null;
    }
    if (!Array.isArray(ids) || !ids.length || !ids.every((id) => typeof id === "string"))
      throw new AppError(400, "invalid_page_check", t("updates.check.page"));
    const checkIds: string[] = ids;
    await once(store, "desk", url.pathname, data.get("requestId") ?? "", Object.fromEntries(data), async (scoped) => {
      await checkPages(scoped.db, building, checkIds, scoped.now());
      return true;
    });
    redirect(res, `/desk?building=${building}#rule-updates`);
    return true;
  }
  if (method === "POST" && url.pathname === "/desk/audience") {
    const data = await formBody(req),
      building = getBuilding(data.get("buildingId") ?? "").id;
    const state = data.get("state") ?? "";
    const audience = state.replace(/^undo-/, "");
    if (![...readers, "unchanged", "metadata"].includes(audience)) {
      redirect(res, `/desk?building=${building}&review=1&did=pick#rule-questions`);
      return true;
    }
    if (!data.get("revision")) throw new AppError(409, "review_changed", t("updates.stale"));
    try {
      await once(store, "desk", url.pathname, data.get("requestId") ?? "", Object.fromEntries(data), async (scoped) => {
        await scoped.setAudience(
          building,
          data.get("pageHash") ?? "",
          data.get("changeId") ?? "",
          state.startsWith("undo-"),
          audience as Parameters<Store["setAudience"]>[4],
          data.get("revision")!,
        );
        return true;
      });
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== "review_changed") throw error;
      redirect(res, `/desk?building=${building}&review=1&did=review_changed#rule-questions`);
      return true;
    }
    redirect(
      res,
      `/desk?building=${building}&did=${state.startsWith("undo-") ? "audience_undo" : "audience"}&change=${encodeURIComponent(data.get("changeId") ?? "")}#content`,
    );
    return true;
  }
  if (method !== "POST" || url.pathname !== "/desk/actions") return false;
  const data = await formBody(req),
    building = getBuilding(data.get("buildingId") ?? "").id,
    guest = encodeURIComponent(data.get("arrivalId") ?? "");
  let did = data.get("state") ?? "";
  const { requestId = "", ...pressed } = Object.fromEntries(data),
    at = revision(data.get("revision"));
  try {
    const knownRulesHash = await rulesBeforeMark(store, data.get("arrivalId") ?? "", did);
    await once(store, "desk", url.pathname, requestId, pressed, async (store) => {
      await store.mark(
        data.get("arrivalId") ?? "",
        data.get("attemptId") || null,
        did,
        data.get("initials") ?? "",
        at,
        did === "sent" || did === "arranged"
          ? shownCopy({
              draftId: data.get("draftId"),
            })
          : undefined,
        knownRulesHash,
      );
      return true;
    });
  } catch (error) {
    if (error instanceof AppError && error.code === "rules_unread") did = "unread";
    else if (error instanceof AppError && ["desk_changed", "new_attempt", "request_id_reused"].includes(error.code))
      did = "changed";
    else throw error;
  }
  redirect(
    res,
    `/desk?building=${building}&guest=${guest}&did=${did}${did === "sent" ? `&sentDraft=${encodeURIComponent(data.get("draftId") ?? "")}` : ""}${data.get("update") === "1" ? "&update=1" : ""}#${data.get("update") === "1" ? "rule-updates" : `arrival-${guest}`}`,
  );
  return true;
}

/** Field by field, so that nothing stored later goes out by accident. For a guest who hasn't sent: no questions, no answers, no quiz. For one who has: only what the page shows, the rule and what this guest thought. */
const issueOut = ({ question, result, applies, place, works, says, knew }: Issue) => {
  const texts = (ids: string[]) => question.options.filter((o) => ids.includes(o.id)).map((o) => o.text);
  return {
    about: question.condition,
    place: place.place,
    reason: place.place === "contact" ? place.reason : null,
    applies,
    knew,
    works,
    picked: texts(result.wrongOptionIds),
    missed: texts(result.missedOptionIds),
    unsure: result.unsure,
    leftOpen: result.leftOpen,
    rule: says,
  };
};
const changeOut = ({
  id,
  heading,
  before,
  after,
  earlier,
  wordingOnly,
  unit,
  topics,
  conditional,
  excluded,
  decision,
  suppressed,
}: RuleChange) => ({
  id,
  heading,
  before,
  after,
  earlier,
  wordingOnly,
  unit: { place: unit.place, before: unit.before, after: unit.after },
  topics,
  conditional,
  excluded,
  suppressed,
  decision: decision && {
    id: decision.id,
    edit: decision.edit,
    place: decision.place,
    before: decision.before,
    after: decision.after,
    audience: decision.audience,
    at: decision.at,
  },
});
const rowOut = ({
  arrival,
  attempt,
  state,
  issues,
  unasked,
  unsaid,
  help,
  stay,
  blank,
  message,
  actions,
  rules,
  quizPaused,
  updates,
}: DeskRow) => ({
  arrival: {
    id: arrival.id,
    buildingId: arrival.buildingId,
    guestName: arrival.guestName,
    arrivalDate: arrival.arrivalDate,
    isDemo: !!arrival.isDemo,
  },
  attempt: attempt && { id: attempt.id, startedAt: attempt.startedAt, submittedAt: attempt.submittedAt },
  state,
  stay,
  help,
  blank,
  issues: issues.map(issueOut),
  unasked: unasked.map(({ id, says, rules, works }) => ({ topic: id, says, rules, works })),
  unsaid,
  message,
  actions: {
    messageSentAt: actions.messageSentAt,
    settledAt: actions.settledAt,
    outcome: actions.outcome,
    initials: actions.initials,
    sentBy: actions.sentBy,
    settledBy: actions.settledBy,
    revision: actions.revision,
  },
  rules: {
    changed: rules.changed,
    unreadSince: rules.unreadSince,
    readAt: rules.readAt,
    updatesHeld: rules.updatesHeld,
  },
  quizPaused,
  updates: updates && {
    changes: updates.changes.map(changeOut),
    observed: updates.observed?.map(changeOut),
    baselineHash: updates.baselineHash,
    pageHash: updates.pageHash,
    copy: { pageHash: updates.copy.pageHash, kind: updates.copy.kind, draftId: updates.copy.draftId },
    history: updates.history.map(({ id, pageHash, kind, context, recordedAt, recordedBy, undoneAt }) => ({
      id,
      pageHash,
      kind,
      context,
      recordedAt,
      recordedBy,
      undoneAt,
    })),
    arrangementNeedsCheck: updates.arrangementNeedsCheck,
    pageChecks: updates.pageChecks?.map(({ id, places }) => ({ id, places })),
  },
});
export async function deskApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  store: Store,
  _origin = "",
): Promise<boolean> {
  const method = req.method === "HEAD" ? "GET" : req.method;
  if (method === "GET" && url.pathname === "/api/desk") {
    json(res, { arrivals: (await store.desk(apiBuilding(url), undefined, _origin)).map(rowOut) });
    return true;
  }
  const match = /^\/api\/desk\/([^/]+)\/actions$/.exec(url.pathname);
  if (method !== "POST" || !match) return false;
  const data = await objectBody(req);
  const copy =
    data.action === "sent" || (data.action === "arranged" && (data.draftId || data.pageHash))
      ? shownCopy(data)
      : undefined;
  const knownRulesHash = await rulesBeforeMark(store, match[1], String(data.action ?? ""));
  await onceIfAsked(req, store, "desk", url.pathname, data, async (store) => {
    await store.mark(
      match[1],
      data.attemptId as string | null,
      String(data.action ?? ""),
      String(data.initials ?? ""),
      revision(data.revision),
      copy,
      knownRulesHash,
    );
    return true;
  });
  json(res, { saved: true });
  return true;
}

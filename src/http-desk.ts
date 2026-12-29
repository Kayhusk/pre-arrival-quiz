import type { IncomingMessage, ServerResponse } from "node:http";
import { AppError, config, getBuilding } from "./config.ts";
import type { Store } from "./store.ts";
import type { DeskRow, Issue } from "./model.ts";
import { deskPage } from "./desk-view.ts";
import { once, onceIfAsked } from "./once.ts";
import { json, html, redirect, revision, formBody, objectBody, apiBuilding } from "./http-common.ts";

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
    html(
      res,
      deskPage(id, await store.desk(id), origin, store.now(), {
        guest: url.searchParams.get("guest") ?? "",
        did: url.searchParams.get("did") ?? "",
      }),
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
    await once(store, "desk", url.pathname, requestId, pressed, async (store) => {
      await store.mark(data.get("arrivalId") ?? "", data.get("attemptId") || null, did, data.get("initials") ?? "", at);
      return true;
    });
  } catch (error) {
    if (error instanceof AppError && ["desk_changed", "new_attempt", "request_id_reused"].includes(error.code))
      did = "changed";
    else throw error;
  }
  redirect(res, `/desk?building=${building}&guest=${guest}&did=${did}#arrival-${guest}`);
  return true;
}

/** Field by field, so that nothing stored later goes out by accident. For a guest who hasn't sent: no questions, no answers, no quiz. For one who has: only what the page shows, the rule and what this guest thought. */
const issueOut = ({ question, result, applies, place, works, says, gone, knew }: Issue) => {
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
    noLongerOnPage: gone,
  };
};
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
  actions,
  rules,
  quizPaused,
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
    json(res, { arrivals: (await store.desk(apiBuilding(url))).map(rowOut) });
    return true;
  }
  const match = /^\/api\/desk\/([^/]+)\/actions$/.exec(url.pathname);
  if (method !== "POST" || !match) return false;
  const data = await objectBody(req);
  await onceIfAsked(req, store, "desk", url.pathname, data, async (store) => {
    await store.mark(
      match[1],
      data.attemptId as string | null,
      String(data.action ?? ""),
      String(data.initials ?? ""),
      revision(data.revision),
    );
    return true;
  });
  json(res, { saved: true });
  return true;
}

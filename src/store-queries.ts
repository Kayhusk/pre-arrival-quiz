import type { Arrival, Attempt, ActionState } from "./model.ts";
export const attemptColumns = `id, arrival_id AS "arrivalId", quiz_id AS "quizId", number, revision, answers, stay, result,
  started_at::text AS "startedAt", submitted_at::text AS "submittedAt"`;
export const arrivalColumns = `id, building_id AS "buildingId", guest_name AS "guestName", arrival_date AS "arrivalDate", token, is_demo AS "isDemo", demo_days AS "demoDays"`;
const noActions = { messageSentAt: null, settledAt: null, outcome: "", sentBy: "", settledBy: "", revision: 0 };
export type DeskRecord = {
  arrival: Arrival;
  attempt: Attempt | null;
  actions: Omit<ActionState, "initials">;
  replies: Record<string, "works" | "help"> | null;
};
/** One line for each arrival: its newest attempt, what the desk has done about it, and whether an earlier state was already settled. */
export const deskQuery = `SELECT
  json_build_object('id',a.id,'buildingId',a.building_id,'guestName',a.guest_name,'arrivalDate',a.arrival_date,'token',a.token,'isDemo',a.is_demo,'demoDays',a.demo_days) AS arrival,
  CASE WHEN t.id IS NOT NULL THEN json_build_object('id',t.id,'arrivalId',t.arrival_id,'quizId',t.quiz_id,'number',t.number,'revision',t.revision,
    'answers',t.answers,'stay',t.stay,'result',t.result,'startedAt',t.started_at::text,'submittedAt',t.submitted_at::text) END AS attempt,
  CASE WHEN d.context IS NULL THEN '${JSON.stringify(noActions)}'::json ELSE json_build_object('revision',d.revision,'messageSentAt',d.message_sent_at::text,
    'settledAt',d.settled_at::text,'outcome',d.outcome,'sentBy',d.sent_by,'settledBy',d.settled_by) END AS actions,
  (SELECT json_object_agg(g.topic,g.reply) FROM guest_replies g WHERE g.attempt_id=t.id) AS replies
  FROM arrivals a
  LEFT JOIN LATERAL (SELECT * FROM attempts WHERE arrival_id=a.id ORDER BY number DESC LIMIT 1) t ON true
  CROSS JOIN LATERAL (SELECT CASE WHEN t.submitted_at IS NULL THEN 'no-quiz' ELSE t.id END AS context) c
  LEFT JOIN desk_actions d ON d.arrival_id=a.id AND d.context=c.context
  WHERE a.building_id=$1 ORDER BY a.arrival_date,a.guest_name,a.id`;

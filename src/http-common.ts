import type { IncomingMessage, ServerResponse } from "node:http";
import { AppError, config, getBuilding } from "./config.ts";
import { t } from "./text.ts";

export function apiBuilding(url: URL) {
  const id = url.searchParams.get("buildingId");
  if (!id) throw new AppError(400, "building_id_required", t("api.buildingId"));
  return getBuilding(id).id;
}

export function json(res: ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}
export function html(res: ServerResponse, data: string, status = 200) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  res.end(data);
}
export function redirect(res: ServerResponse, path: string) {
  res.writeHead(303, { Location: path });
  res.end();
}
export function revision(value: unknown) {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    value === "" ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) < 0
  )
    throw new AppError(400, "invalid_revision", "Include the saved answer revision.");
  return Number(value);
}
export async function body(req: IncomingMessage) {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += Buffer.byteLength(chunk);
    if (size > config.bodyLimitBytes) throw new AppError(413, "body_too_large", "That request is too large.");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}
export async function objectBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!req.headers["content-type"]?.startsWith("application/json"))
    throw new AppError(415, "json_required", "Use application/json.");
  let data: unknown;
  try {
    data = JSON.parse(await body(req));
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(400, "invalid_json", "That JSON is not valid.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new AppError(400, "object_required", "Use a JSON object.");
  return data as Record<string, unknown>;
}
export async function formBody(req: IncomingMessage) {
  if (!req.headers["content-type"]?.startsWith("application/x-www-form-urlencoded"))
    throw new AppError(415, "form_required", "Use the form on this page.");
  return new URLSearchParams(await body(req));
}

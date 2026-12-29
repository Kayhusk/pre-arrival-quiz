import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "./config.ts";

const cookieName = "__Host-quiz";
export const signOutCookie = () => cookieName + "=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax";
const seconds = () => Math.floor(Date.now() / 1000);
const lifetime = () => config.demoAccess.sessionDays * 24 * 60 * 60;
const digest = (value: string) => createHash("sha256").update(value).digest();

function signature(code: string, origin: string, payload: string) {
  const key = createHmac("sha256", code).update("quiz-demo/session/v1").digest();
  return createHmac("sha256", key)
    .update(origin + "\n" + payload)
    .digest("base64url");
}

export function sessionCookie(code: string, origin: string, now = seconds()) {
  const payload = `${now + lifetime()}.${randomBytes(16).toString("base64url")}`;
  return `${cookieName}=${payload}.${signature(code, origin, payload)}; Path=/; Max-Age=${lifetime()}; HttpOnly; Secure; SameSite=Lax`;
}

export function signedIn(header: string | undefined, code: string, origin: string, now = seconds()) {
  if (!header || !code) return false;
  const cookies = header
    .split(";")
    .map((value) => value.trim())
    .filter((value) => value.startsWith(cookieName + "="));
  if (cookies.length !== 1) return false;
  const token = cookies[0].slice(cookieName.length + 1);
  const match = /^(\d+)\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match || Number(match[1]) <= now || Number(match[1]) > now + lifetime()) return false;
  const expected = signature(code, origin, match[1] + "." + match[2]);
  return timingSafeEqual(Buffer.from(expected), Buffer.from(match[3]));
}

export function basicPassword(header: string) {
  const decoded = /^Basic /i.test(header) ? Buffer.from(header.slice(6), "base64").toString("utf8") : "";
  const separator = decoded.indexOf(":");
  return separator > 0 ? decoded.slice(separator + 1) : "";
}

export function checkCode(input: string, code: string) {
  return !!code && timingSafeEqual(digest(input), digest(code));
}

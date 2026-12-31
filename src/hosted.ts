import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { basicPassword, checkCode, sessionCookie, signedIn, signOutCookie } from "./access.ts";
import { formBody, handler } from "./http.ts";
import { staffDisplay } from "./staff-display.ts";
import { t } from "./text.ts";
import { h } from "./view-common.ts";
import { doorPage } from "./door.ts";
import { localOpen, requiredRole, roleCode, staffCodes, type Codes, type StaffRole } from "./roles.ts";
import type { Store } from "./store.ts";
import { setTimeout as pause } from "node:timers/promises";
import { watched } from "./request-log.ts";
import { AppError, config } from "./config.ts";

const assets = new Set(["/door.css", "/fonts/dm-sans.woff2", "/fonts/source-serif-4-normal.woff2"]);

export function localHandler(
  store: Store,
  origin: string,
  codes = staffCodes(),
  staffPagesNeedCode = config.staffPagesNeedCode,
) {
  return protectedHandler(async () => store, origin, codes, { local: true, staffPagesNeedCode });
}

function door(res: ServerResponse, role: StaffRole, retry: string | null, closed: boolean, switching?: StaffRole) {
  res.writeHead(401, { "Content-Type": "text/html; charset=utf-8" });
  res.end(doorPage(retry === "wrong", role, closed, retry === "expired", switching));
}

function redirect(res: ServerResponse, url: URL) {
  res.writeHead(303, { Location: url.pathname + url.search });
  res.end();
}

// An expired sign-in must never replay an action. Resume at its readable page.
function resume(url: URL, form: URLSearchParams) {
  const building = config.buildings.find((b) => b.id === form.get("buildingId"));
  if (url.pathname === "/arrivals") url.pathname = building ? "/buildings/" + building.id : "/desk";
  if (url.pathname.startsWith("/manager/") && url.pathname !== "/manager/rules") url.pathname = "/manager/quizzes";
  if (url.pathname.startsWith("/desk/")) url.pathname = "/desk";
  if (building && !url.pathname.startsWith("/buildings/")) url.searchParams.set("building", building.id);
}

export function protectedHandler(
  load: () => Promise<Store>,
  origin: string,
  codes: Codes,
  options: { local?: boolean; staffPagesNeedCode?: boolean } = {},
) {
  const local = options.local === true && localOpen(origin, codes);
  const needsCode = options.staffPagesNeedCode ?? config.staffPagesNeedCode;
  const open = local || !needsCode;
  return (req: IncomingMessage, res: ServerResponse) => watched(req, res, () => guard(req, res));
  async function guard(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
    const listener = req.socket.localAddress + ":" + req.socket.localPort;
    if (
      options.local === true &&
      req.socket.localAddress === "127.0.0.1" &&
      origin === "http://" + listener &&
      req.headersDistinct.host?.length === 1 &&
      req.headers.host === "localhost:" + req.socket.localPort
    ) {
      const path = req.url ?? "/";
      if (
        !["GET", "HEAD"].includes(req.method ?? "") ||
        !path.startsWith("/") ||
        path.startsWith("//") ||
        /[\\\r\n\t]/.test(path)
      ) {
        res.writeHead(421);
        res.end();
        return;
      }
      res.writeHead(308, { Location: origin + path, "Cache-Control": "no-store" });
      res.end();
      return;
    }
    // Only startup settings can grant open access. Host can only narrow it.
    if (local) {
      if (origin !== "http://" + listener || req.headersDistinct.host?.length !== 1 || req.headers.host !== listener) {
        res.writeHead(421);
        res.end();
        return;
      }
    }
    res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
    const app = () => staffDisplay.run({ open }, async () => handler(await load(), origin)(req, res));

    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    );

    const raw = req.url ?? "/";
    if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\") || /[\r\n\t]/.test(raw)) {
      res.writeHead(400);
      res.end();
      return;
    }
    const url = new URL(raw, origin);
    if (url.origin !== origin || /^\/(?:\/|%2f|%5c)/i.test(url.pathname)) {
      res.writeHead(400);
      res.end();
      return;
    }
    const read = req.method === "GET" || req.method === "HEAD";
    if (read && assets.has(url.pathname)) {
      const content = await readFile("public" + url.pathname);
      res.writeHead(200, { "Content-Type": url.pathname.endsWith(".css") ? "text/css; charset=utf-8" : "font/woff2" });
      res.end(content);
      return;
    }
    if (url.pathname === "/sign-out" && req.method === "POST") {
      if (req.headers.origin !== origin) {
        res.writeHead(403);
        res.end();
        return;
      }
      res.setHeader("Set-Cookie", signOutCookie());
      return redirect(res, new URL("/", origin));
    }
    const role = requiredRole(url.pathname);
    if (!read && role !== "public" && !needsCode && req.headers.origin !== origin) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (!read && req.headers.origin && req.headers.origin !== origin) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (role === "unknown") {
      res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<p>${h(t("door.missing"))} <a href="/">${h(t("nav.back"))}</a></p>`);
      return;
    }
    if (role === "public" || open) return app();

    const code = roleCode(codes, role);
    const api = url.pathname.startsWith("/api/");
    // One host cookie, scoped to this origin and role. Changing roles overwrites it.
    const scope = origin + "/" + role;
    const signed = signedIn(req.headers.cookie, code, scope);
    const authorization = req.headers.authorization;
    if (api) {
      if (code && (authorization ? checkCode(basicPassword(authorization), code) : signed)) {
        if (!read && !authorization && req.headers.origin !== origin) {
          res.writeHead(403);
          res.end();
          return;
        }
        return app();
      }
      if (code && authorization) await pause(config.demoAccess.failureDelayMs);
      res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "staff_access_required", message: t("door.api") }));
      return;
    }
    if (!code) return door(res, role, null, true);
    const formPost =
      req.method === "POST" &&
      req.headers["content-type"]?.split(";")[0].trim() === "application/x-www-form-urlencoded";
    if (!read && req.headers.origin !== origin) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (signed) return app();
    if (formPost) {
      let data: URLSearchParams;
      try {
        data = await formBody(req);
      } catch (error) {
        res.writeHead(error instanceof AppError ? error.status : 400);
        res.end();
        return;
      }
      url.searchParams.delete("access");
      url.searchParams.delete("code");
      resume(url, data);
      if (!data.has("code")) {
        url.searchParams.set("access", "expired");
        return redirect(res, url);
      }
      if (data.size === 1 && checkCode(data.get("code")!.trim(), code)) {
        res.setHeader("Set-Cookie", sessionCookie(code, scope));
      } else {
        await pause(config.demoAccess.failureDelayMs);
        url.searchParams.set("access", "wrong");
      }
      return redirect(res, url);
    }
    if (authorization) {
      if (checkCode(basicPassword(authorization), code)) return app();
      await pause(config.demoAccess.failureDelayMs);
    }
    const other = role === "desk" ? "manager" : "desk";
    const switching = signedIn(req.headers.cookie, roleCode(codes, other), origin + "/" + other);
    return door(res, role, url.searchParams.get("access"), false, switching ? other : undefined);
  }
}

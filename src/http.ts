import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { AppError } from "./config.ts";
import { Store } from "./store.ts";
import * as views from "./views.ts";

import { json, html } from "./http-common.ts";
import { t } from "./text.ts";
import { apiRoutes } from "./http-api.ts";
import { homeRoutes } from "./http-home.ts";
import { guestRoutes } from "./http-guest.ts";
import { deskRoutes } from "./http-desk.ts";
import { managerRoutes } from "./http-manager.ts";
export { formBody } from "./http-common.ts";

export function handler(store: Store, origin: string) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    let path = req.url ?? "/";
    const method = req.method === "HEAD" ? "GET" : req.method;
    try {
      if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\"))
        throw new AppError(400, "invalid_path", "Use a path in this app.");
      const url = new URL(path, origin);
      path = url.pathname;
      if (method !== "GET" && req.headers.origin && req.headers.origin !== origin)
        throw new AppError(403, "origin_rejected", "Use this app to send your answers.");
      if (method === "GET" && path === "/robots.txt") {
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("User-agent: *\nDisallow: /\n");
        return;
      }
      if (
        method === "GET" &&
        [
          "/style.css",
          "/home.css",
          "/staff.css",
          "/staff-shell.css",
          "/staff-desk.css",
          "/staff-manager.css",
          "/app.js",
          "/icon.svg",
          "/subjects.svg",
          "/harbor.svg",
          "/street.svg",
          "/fonts/dm-sans.woff2",
          "/fonts/source-serif-4-normal.woff2",
          "/fonts/source-serif-4-italic.woff2",
        ].includes(path)
      ) {
        const contents = await readFile(`public${path}`);
        res.writeHead(200, {
          "Content-Type": path.endsWith(".css")
            ? "text/css; charset=utf-8"
            : path.endsWith(".js")
              ? "text/javascript; charset=utf-8"
              : path.endsWith(".woff2")
                ? "font/woff2"
                : "image/svg+xml",
        });
        res.end(contents);
        return;
      }
      if (
        (await apiRoutes(req, res, url, store, origin)) ||
        (await homeRoutes(req, res, url, store, origin)) ||
        (await guestRoutes(req, res, url, store, origin)) ||
        (await deskRoutes(req, res, url, store, origin)) ||
        (await managerRoutes(req, res, url, store, origin))
      )
        return;
      throw new AppError(404, "not_found", "That page or API route is not available.");
    } catch (error) {
      const status = error instanceof AppError ? error.status : 500;
      const message =
        error instanceof AppError
          ? path.startsWith("/api/") && error.code === "request_id_required"
            ? t("api.requestId", { method: req.method ?? "POST", path })
            : error.message
          : "This page cannot load right now. Please try again.";
      if (!(error instanceof AppError))
        console.error("request_failed", error instanceof Error ? error.name : "unknown");
      if (path.startsWith("/api/"))
        json(res, { error: error instanceof AppError ? error.code : "internal_error", message }, status);
      else html(res, views.lostPage(error, path), status);
    }
  };
}

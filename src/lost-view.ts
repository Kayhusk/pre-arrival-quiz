import { AppError } from "./config.ts";
import { t } from "./text.ts";
import { h, layout } from "./view-common.ts";

type Lost = "link" | "page" | "old" | "form" | "busy";
/** A page for whoever ends up nowhere. It never leads back to the address that just failed, and it is decided by the code, not by the words of the error. */
export function lostPage(error: unknown, path: string) {
  const code = error instanceof AppError ? error.code : "",
    status = error instanceof AppError ? error.status : 500;
  const guest = /^\/guest\/[^/]+/.exec(path)?.[0];
  const kind: Lost =
    code === "link_not_found"
      ? "link"
      : status >= 500
        ? "busy"
        : guest
          ? "old"
          : (status === 404 && code !== "arrival_not_found") || code === "invalid_path"
            ? "page"
            : "form";
  // An unknown attempt under a link that works: the link itself still knows where to go on.
  const staff = /^\/(desk|manager)/.exec(path)?.[0] ?? (/^\/(arrivals|buildings)/.test(path) ? "/desk" : null);
  const go = {
    link: ["/", "lost.home"],
    page: ["/", "lost.home"],
    old: [guest ?? "/", "lost.old.go"],
    form: staff ? ([staff, "lost.form.go"] as const) : (["/", "lost.home"] as const),
    busy: [guest ?? staff ?? "/", "lost.busy.go"],
  } as const;
  const [href, label] = go[kind];
  return layout(
    t(`lost.${kind}.title`),
    `<h1>${h(t(`lost.${kind}.title`))}</h1><p>${h(t(`lost.${kind}.text`))}</p>${kind === "link" ? "" : `<a class="button main" href="${h(href)}">${h(t(label))}</a>`}`,
  );
}

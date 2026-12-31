import { questionsText } from "./text.questions.ts";
import { guestText } from "./text.guest.ts";
import { deskText } from "./text.desk.ts";
import { managerText } from "./text.manager.ts";
import { homeText } from "./text.home.ts";
import { sharedText } from "./text.shared.ts";
import { rulesText } from "./text.rules.ts";
export const text = {
  ...guestText,
  ...deskText,
  ...managerText,
  ...homeText,
  ...sharedText,
  ...questionsText,
  ...rulesText,
} as const;
export function t(key: keyof typeof text, values: Record<string, string | number> = {}) {
  return text[key].replace(/\{([^}]+)\}/g, (_, name: string) => String(values[name] ?? `{${name}}`));
}
/** "parking and animals" */
export const listed = (items: string[]) => new Intl.ListFormat("en-US", { type: "conjunction" }).format(items);

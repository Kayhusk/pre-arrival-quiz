import {guestText} from './text.guest.ts';
import {deskText} from './text.desk.ts';
import {managerText} from './text.manager.ts';
import {homeText} from './text.home.ts';
import {sharedText} from './text.shared.ts';
export const text={...guestText,...deskText,...managerText,...homeText,...sharedText} as const;
export function t(key: keyof typeof text, values: Record<string, string | number> = {}) {
  return text[key].replace(/\{([^}]+)\}/g, (_, name: string) => String(values[name] ?? `{${name}}`));
}

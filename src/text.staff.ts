import { deskText } from "./text.desk.ts";
import { managerText } from "./text.manager.ts";
import { sharedText } from "./text.shared.ts";
export const staffText = { ...deskText, ...managerText, ...sharedText } as const;

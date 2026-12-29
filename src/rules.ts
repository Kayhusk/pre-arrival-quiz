import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { getBuilding } from "./config.ts";
export const sourceHash = (text: string) => createHash("sha256").update(text).digest("hex");
export const readRules = (buildingId: string): string =>
  readFileSync(`rules/${getBuilding(buildingId).rulesFile}`, "utf8");

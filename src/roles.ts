import { config } from "./config.ts";

export type StaffRole = "desk" | "manager";
export type Codes = Partial<Record<StaffRole, string>>;
export const roleLabel = (role: StaffRole) => (role === "desk" ? "Front desk" : "Manager");

export function staffCodes(env: NodeJS.ProcessEnv = process.env): Codes {
  return { desk: env.DESK_ACCESS_CODE, manager: env.MANAGER_ACCESS_CODE };
}

export function roleCode(codes: Codes, role: StaffRole) {
  const code = codes[role]?.trim() ?? "";
  const other = role === "desk" ? "manager" : "desk";
  return [...code].length >= config.demoAccess.minimumLength && code !== codes[other]?.trim() ? code : "";
}

export function localOpen(origin: string, codes: Codes) {
  return /^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && codes.desk === undefined && codes.manager === undefined;
}

/** Use the same parsed pathname as the router. An unknown route never gains staff privileges. */
export function requiredRole(path: string): StaffRole | "public" | "unknown" {
  if (/^\/(?:api\/)?manager(?:\/|$)/.test(path) || /^\/api\/buildings\/[^/]+\/quizzes(?:\/|$)/.test(path))
    return "manager";
  if (/^\/(?:(?:api\/)?(?:desk|arrivals)|buildings)(?:\/|$)/.test(path)) return "desk";
  if (
    /^\/(?:guest|api\/guest|raw-rules|rules)\//.test(path) ||
    /^\/(?:api\/(?:health|buildings)|try|robots\.txt|[a-z-]+\.(?:svg|css|js)|fonts\/[a-z0-9-]+\.woff2)?$/.test(path)
  )
    return "public";
  return "unknown";
}

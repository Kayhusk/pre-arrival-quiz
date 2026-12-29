export function hostedOrigins(env: Record<string, string | undefined>): string[] {
  const values = env.APP_ORIGIN
    ? [env.APP_ORIGIN]
    : [env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL]
        .filter((v): v is string => !!v)
        .map((v) => `https://${v}`);
  if (!values.length) throw new Error("No hosted origin is configured.");
  for (const value of values) {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.origin !== value || url.username || url.password)
      throw new Error("Hosted origins must be exact HTTPS origins.");
  }
  return [...new Set(values)];
}

/** Platform variables define the allowlist; an arbitrary Host header never becomes an allowed origin. */
export function requestOrigin(host: string | undefined, origins: string[]): string | undefined {
  return origins.find((origin) => new URL(origin).host === host?.toLowerCase());
}

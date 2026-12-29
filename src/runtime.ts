import { config } from "./config.ts";
export function localRuntime(env: Record<string, string | undefined> = process.env) {
  const host = env.HOST || config.host,
    port = Number(env.PORT || config.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Choose a valid local port.");
  return { host, port, origin: `http://${host}:${port}` };
}

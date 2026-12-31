import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { Store } from "./store-fixture.ts";
import { localHandler } from "../src/hosted.ts";

async function command(port: number, address?: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, HOST: "127.0.0.1", PORT: String(port) };
  delete env.DESK_ACCESS_CODE;
  delete env.MANAGER_ACCESS_CODE;
  return new Promise<{ code: number | string; out: string }>((resolve) => {
    execFile("npm", ["run", "seed:demo", ...(address ? ["--", address] : [])], { env }, (error, stdout, stderr) => {
      resolve({ code: error?.code ?? 0, out: stdout + stderr });
    });
  });
}

test("the README seed command fills a local open desk, while protected and foreign targets still need a code", async () => {
  for (const mode of ["open", "protected", "foreign"] as const) {
    const store = new Store("memory://");
    await store.init();
    const server = createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address !== "string");
    server.on(
      "request",
      localHandler(
        store,
        `http://127.0.0.1:${address.port}`,
        mode === "protected" ? { desk: "unit-test-desk-code-for-seeding" } : {},
        true,
      ),
    );
    try {
      const result = await command(address.port, mode === "foreign" ? "https://outside.invalid" : undefined);
      assert.equal(result.code, mode === "open" ? 0 : 1, result.out);
      assert.equal(
        (await store.db.query<{ n: number }>("SELECT count(*)::int AS n FROM arrivals")).rows[0].n,
        mode === "open" ? 9 : 0,
      );
      if (mode === "foreign") assert.match(result.out, /Set DESK_ACCESS_CODE in the environment/);
      if (mode === "open") {
        assert.match(result.out, /Sample guests added 9, already present 0/);
        const repeat = await command(address.port);
        assert.equal(repeat.code, 0, repeat.out);
        assert.match(repeat.out, /Sample guests added 0, already present 9/);
        assert.equal((await store.db.query<{ n: number }>("SELECT count(*)::int AS n FROM arrivals")).rows[0].n, 9);
      }
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await store.close();
    }
  }
});

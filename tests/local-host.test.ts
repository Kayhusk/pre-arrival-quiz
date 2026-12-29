import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, get } from "node:http";
import { once } from "node:events";
import { localHandler } from "../src/hosted.ts";
import { Store } from "./store-fixture.ts";

test("open staff pages and API accept only the listening loopback address and port", async () => {
  const store = new Store("memory://");
  const server = createServer();
  try {
    await store.init();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address();
    assert(addr && typeof addr !== "string");
    const host = addr.address + ":" + addr.port;
    const origin = "http://" + host;
    server.on("request", localHandler(store, origin, {}));
    const read = (authority: string, path = "/api/desk?buildingId=harbor-lofts") =>
      new Promise<number | undefined>((resolve, reject) => {
        get(origin + path, { headers: { Host: authority } }, (res) => {
          res.resume();
          resolve(res.statusCode);
        }).on("error", reject);
      });
    assert.equal(await read(host), 200);
    assert.equal(await read("outside.example:" + addr.port), 421);
    assert.equal(await read("127.0.0.1:1"), 421);
    assert.equal(await read("127.0.0.1", "/desk"), 421);
    const path = "/desk?building=harbor-lofts";
    const alias = await new Promise<{ status: number | undefined; location: string | undefined }>((resolve) =>
      get(origin + path, { headers: { Host: "localhost:" + addr.port } }, (res) => {
        res.resume();
        resolve({ status: res.statusCode, location: res.headers.location });
      }),
    );
    assert.deepEqual(alias, { status: 308, location: origin + path });
  } finally {
    server.closeAllConnections();
    server.close();
    await store.close();
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { localRuntime } from "../src/runtime.ts";
test("server and seed use the same HOST and PORT overrides", () => {
  assert.equal(localRuntime({ HOST: "127.0.0.1", PORT: "8814" }).origin, "http://127.0.0.1:8814");
  assert.throws(() => localRuntime({ PORT: "wrong" }), /valid local port/);
});

import { localRuntime } from "../src/runtime.ts";
import { seedDemo } from "../src/demo.ts";
import { localOpen, staffCodes } from "../src/roles.ts";

try {
  const base = process.argv[2] ?? localRuntime().origin;
  const code = process.env.DESK_ACCESS_CODE?.trim();
  if (!code && !localOpen(new URL(base).origin, staffCodes())) {
    console.error("Set DESK_ACCESS_CODE in the environment before adding sample guests.");
    process.exitCode = 1;
  } else {
    const result = await seedDemo(base, code);
    console.log(`Sample guests added ${result.created}, already present ${result.skipped}.`);
  }
} catch {
  console.error("Could not add sample guests. Check the address and desk access, then try again.");
  process.exitCode = 1;
}

// Preload for calendar verification only. Application processes never import this file.
const fixed = Date.parse(process.env.TEST_NOW ?? "");
if (!Number.isFinite(fixed)) throw new Error("TEST_NOW must name a valid test instant.");
const OriginalDate = Date;
// A spawned real server needs cache time to pass while its calendar stays in the test year.
const began = performance.now();
const now = () => fixed + (process.env.TEST_CLOCK_TICKS === "1" ? performance.now() - began : 0);
globalThis.Date = new Proxy(OriginalDate, {
  construct(target, args, newTarget) {
    return Reflect.construct(target, args.length ? args : [now()], newTarget);
  },
  apply() {
    return new OriginalDate(now()).toString();
  },
  get(target, key, receiver) {
    return key === "now" ? now : Reflect.get(target, key, receiver);
  },
});

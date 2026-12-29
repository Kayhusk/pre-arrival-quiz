// Preload for calendar verification only. Application processes never import this file.
const fixed = Date.parse(process.env.TEST_NOW ?? "");
if (!Number.isFinite(fixed)) throw new Error("TEST_NOW must name a valid test instant.");
const OriginalDate = Date;
globalThis.Date = new Proxy(OriginalDate, {
  construct(target, args, newTarget) {
    return Reflect.construct(target, args.length ? args : [fixed], newTarget);
  },
  apply() {
    return new OriginalDate(fixed).toString();
  },
  get(target, key, receiver) {
    return key === "now" ? () => fixed : Reflect.get(target, key, receiver);
  },
});

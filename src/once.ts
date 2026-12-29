import type { IncomingMessage } from "node:http";
import { idempotent, joinedDatabase } from "./idempotency.ts";
import type { Store } from "./store.ts";

/** One press is one action, however often it arrives. The first result is kept under the form's own key; the same key with anything else in the form is refused. */
export const once = <T>(
  store: Store,
  role: "desk" | "guest",
  path: string,
  key: string,
  body: unknown,
  work: (store: Store) => Promise<T>,
): Promise<T> =>
  idempotent(store.db, { key, role, path }, body, (tx) =>
    work(Object.create(store, { db: { value: joinedDatabase(tx) } }) as Store),
  );

/** A program may send `Idempotency-Key`. Without one its call counts by itself. */
export const onceIfAsked = <T>(
  req: IncomingMessage,
  store: Store,
  role: "desk" | "guest",
  path: string,
  body: unknown,
  work: (store: Store) => Promise<T>,
): Promise<T> => {
  const key = req.headers["idempotency-key"];
  return key === undefined ? work(store) : once(store, role, path, String(key), body, work);
};

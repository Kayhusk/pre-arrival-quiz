import assert from "node:assert/strict";
import type { Store } from "../src/store.ts";
import type { Review } from "../src/store-updates.ts";
type FixtureChoice = Exclude<Parameters<Store["setAudience"]>[4], undefined>;

/** Legacy choice tests supply the revision now carried by the actual desk form. */
export async function chooseReview(store: Store, ...args: Parameters<Store["setAudience"]>) {
  const [building, page, id, undo = false, audience = "nobody", revision] = args;
  const reviews = (await store.deskWithReviews(building)).reviews;
  const review = reviews.find(
    (review) => review.id === id || review.decision?.id === id || review.decision?.edit === id,
  );
  assert(
    review,
    `the choice must still be offered by the desk: ${JSON.stringify({ id, undo, reviews: reviews.map(({ id, decision, pending, before, after }) => ({ id, decision, pending, before, after })) })}`,
  );
  return store.setAudience(building, page, id, undo, audience, revision ?? review.revision);
}

/** A fixture clerk explicitly approves new wording before a message-history test starts.
 * reader-decisions and desk-rule-review cover changes waiting for a reader decision.
 * No heading, word or trip answer chooses the audience here.
 */
export async function reviewPending(
  store: Store,
  building: string,
  choice: FixtureChoice | ((review: Review) => FixtureChoice) = "everybody",
) {
  const answered = new Set<string>();
  for (;;) {
    const review = (await store.deskWithReviews(building)).reviews.find((review) => review.pending);
    if (!review) return;
    const key = review.id + review.revision;
    assert(!answered.has(key), "the fixture choice must settle a review");
    answered.add(key);
    await store.setAudience(
      building,
      review.pageHash,
      review.id,
      false,
      typeof choice === "function" ? choice(review) : choice,
      review.revision,
    );
  }
}

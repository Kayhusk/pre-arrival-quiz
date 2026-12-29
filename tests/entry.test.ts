import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.ts';
import { h, home, registration } from '../src/views.ts';

test('the chooser offers each house in every role without linking to itself', () => {
  const page = home();
  assert(!page.includes('href="/"'));
  for (const b of config.buildings) {
    assert(page.includes(`src="/${h(b.art || 'street.svg')}"`));
    assert(page.includes(`href="/buildings/${b.id}"`));
    for (const role of ['desk', 'manager']) assert(page.includes(`href="/${role}?building=${b.id}"`));
  }
});

for (const b of config.buildings) {
  test(`${b.id} booking keeps the guest here and staff links after the form`, () => {
    const page = registration(b.id);
    assert(page.includes(`A real guest gets this link in a message from ${b.desk}.`));
    assert(page.includes(`src="/${h(b.art || 'street.svg')}"`));
    assert(page.includes('href="/"'));
    assert(!page.includes(`href="/buildings/${b.id}"`));
    assert(page.includes('aria-current="page">Guest'));
    assert(page.includes(`name="buildingId" value="${b.id}"`));
    assert.match(page, /name="guestName"[^>]* required/);
    assert.match(page, /name="arrivalDate"[^>]* required/);
    const end = page.indexOf('</form>');
    assert(end > 0);
    for (const role of ['desk', 'manager']) assert(page.indexOf(`href="/${role}?building=${b.id}"`) > end);
  });
}

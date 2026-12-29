import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doorPage } from '../src/door.ts';

test('the door asks only for the role code and posts back to the same address', () => {
  for (const page of [doorPage(), doorPage(true)]) {
    assert.match(page, /<form method="post">/);
    assert.equal(page.match(/<input\b/g)?.length, 1);
    assert.equal(page.match(/<button\b/g)?.length, 1);
    assert.match(page, /<label for="code">Access code<\/label>/);
    const input = page.match(/<input\b[^>]*>/)?.[0] ?? '';
    for (const attr of ['type="password"', 'name="code"', 'id="code"', 'autocomplete="current-password"', 'required']) {
      assert(input.includes(attr), attr);
    }
    assert.doesNotMatch(input, /\bvalue=/);
    assert.match(page, /front desk access code/);
    assert.deepEqual(page.match(/(?:src|href)="(?!#)[^"]*"/g), ['href="/door.css"','href="/"']);
    assert.doesNotMatch(page, /<script|<style|<base\s|formaction=/i);
  }
});

test('a rejected code gets a fresh field and a linked error', () => {
  assert.doesNotMatch(doorPage(), /aria-invalid|role="alert"|autofocus/);
  const retry = doorPage(true);
  assert.match(retry, /<title>Check your access code/);
  assert.match(retry, /id="problem" role="alert">That access code/);
  assert.match(retry, /aria-invalid="true"/);
  assert.match(retry, /aria-describedby="[^"]*problem/);
  assert.match(retry, /autofocus/);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { indicator, PROMPT_MS, Prompts, REQUESTS } from '../src/requests.ts';

test('a known request becomes a prompt with the text of the app', () => {
  const p = new Prompts();
  assert.equal(p.add('tires', 'Ben', 0), true);
  assert.deepEqual(p.current(1000), [{ id: 1, text: 'Show the tires', from: 'Ben', until: PROMPT_MS }]);
});

test('an unknown id or free text is dropped', () => {
  const p = new Prompts();
  assert.equal(p.add('Give me a discount', 'Ben', 0), false);
  assert.equal(p.add('__proto__', 'Ben', 0), false);
  assert.deepEqual(p.current(0), []);
});

test('prompts expire, keep the newest three, and a repeat moves to the top', () => {
  const p = new Prompts();
  p.add('tires', 'Ben', 0);
  p.add('interior', 'Ben', 1000);
  p.add('engine', 'Ben', 2000);
  p.add('odometer', 'Ben', 3000);
  assert.deepEqual(p.current(3000).map((x) => x.text), ['Show the odometer', 'Open the engine bay', 'Show the interior']);
  p.add('interior', 'Ben', 4000);
  assert.deepEqual(p.current(4000).map((x) => x.text), ['Show the interior', 'Show the odometer', 'Open the engine bay']);
  assert.deepEqual(p.current(2000 + PROMPT_MS + 1).map((x) => x.text), ['Show the interior', 'Show the odometer']);
  assert.deepEqual(p.current(10 * PROMPT_MS), []);
});

test('the buyer page and the app know the same request ids', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../server/public/index.html', import.meta.url), 'utf8');
  for (const id of Object.keys(REQUESTS)) assert.match(html, new RegExp(`\\['${id}',`));
});

test('the connection indicator', () => {
  assert.equal(indicator('excellent', false).text, 'Good signal');
  assert.equal(indicator('poor', false).text, 'Weak signal');
  assert.match(indicator('good', true).text, /Reconnecting/);
});

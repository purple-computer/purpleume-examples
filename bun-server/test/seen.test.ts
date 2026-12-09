import { expect, it } from 'bun:test';

import { SeenIds } from '../webhooks.ts';

it('remembers an id for a day, then forgets it', () => {
  const seen = new SeenIds(1000);
  expect(seen.add('evt_1', 0)).toBe(true);
  expect(seen.add('evt_1', 500)).toBe(false);
  expect(seen.add('evt_2', 600)).toBe(true);
  expect(seen.add('evt_1', 1200)).toBe(true); // older than keepMs: forgotten
  expect(seen.add('evt_2', 1300)).toBe(false);
});

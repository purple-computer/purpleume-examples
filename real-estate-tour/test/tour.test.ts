import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Attendance, duration, LABELS, signalBanner } from '../src/tour.ts';

test('the banner shows for a weak signal and a reconnect only', () => {
  assert.equal(signalBanner('excellent', false), undefined);
  assert.equal(signalBanner('good', false), undefined);
  assert.match(signalBanner('poor', false)!, /Weak signal/);
  assert.match(signalBanner('lost', false)!, /Weak signal/);
  assert.match(signalBanner('good', true)!, /Reconnecting/);
});

test('labels fit a message topic payload and are unique', () => {
  assert.equal(new Set(LABELS).size, LABELS.length);
  for (const l of LABELS) assert.ok(l.length > 0 && l.length <= 40);
});

test('attendance adds up visits, and counts those still watching', () => {
  const a = new Attendance();
  a.joined('buyer-1', 'Ben', 0);
  a.joined('buyer-2', 'Cleo', 10_000);
  a.joined('buyer-1', 'Ben', 20_000); // a second joined event changes nothing
  a.left('buyer-1', 60_000);
  a.joined('buyer-1', 'Ben', 100_000);
  a.left('buyer-1', 130_000);
  a.left('nobody', 130_000);
  const s = a.summary(190_000);
  assert.deepEqual(s, [
    { identity: 'buyer-2', name: 'Cleo', seconds: 180 },
    { identity: 'buyer-1', name: 'Ben', seconds: 90 },
  ]);
  // Asking again later goes on counting Cleo, not Ben.
  assert.equal(a.summary(200_000)[0].seconds, 190);
});

test('durations read as minutes and seconds', () => {
  assert.equal(duration(5), '5 s');
  assert.equal(duration(75), '1 min 15 s');
  assert.equal(duration(600), '10 min 0 s');
});

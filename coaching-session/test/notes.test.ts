import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MemoryStore } from '../lib/memory-store';
import { NOTES_MAX, notesError } from '../lib/rules';
import type { Booking } from '../lib/store';
import { bookingView } from '../lib/views';

const T0 = Date.UTC(2030, 0, 1, 9, 0);
const b: Booking = {
  id: 'b1',
  slotId: 's1',
  start: T0,
  end: T0 + 30 * 60_000,
  price: 3000,
  status: 'paid',
  clientId: 'c-x',
  clientName: 'Kim',
  holdUntil: 0,
  checkoutSessionId: 'cs_1',
  checkoutUrl: null,
  room: 'coaching-b1',
  closed: false,
};

test('saving one field keeps the other', async () => {
  const s = new MemoryStore(() => T0);
  assert.deepEqual(await s.notes('b1'), { private: '', summary: '', updatedAt: 0 });
  await s.saveNotes('b1', { private: 'tired today' }, T0 + 1);
  await s.saveNotes('b1', { summary: 'Practise the opening twice a day.' }, T0 + 2);
  assert.deepEqual(await s.notes('b1'), { private: 'tired today', summary: 'Practise the opening twice a day.', updatedAt: T0 + 2 });
});

test('what the coach may save: text, at most NOTES_MAX characters', () => {
  assert.equal(notesError({ private: 'ok' }), null);
  assert.equal(notesError({ summary: '' }), null);
  assert.ok(notesError({}));
  assert.ok(notesError({ private: 42 }));
  assert.ok(notesError({ summary: 'x'.repeat(NOTES_MAX + 1) }));
});

test('the client never gets the private notes, and gets the summary only after the end', () => {
  const notes = { private: 'tired today', summary: 'Practise the opening.', updatedAt: T0 };
  const during = bookingView(b, 'client', T0 + 10 * 60_000, notes, []);
  const after = bookingView(b, 'client', b.end, notes, []);
  assert.equal(during.summary, null);
  assert.equal(after.summary, 'Practise the opening.');
  for (const v of [during, after]) {
    assert.ok(!JSON.stringify(v).includes('tired today'));
    assert.equal(v.attendance, null);
  }
});

test('the coach gets the attendance, not the notes, in the status view', () => {
  const notes = { private: 'tired today', summary: 'Practise the opening.', updatedAt: T0 };
  const v = bookingView(b, 'coach', T0 + 11 * 60_000, notes, []);
  assert.equal(v.attendance?.client.arrival, 'no_show');
  assert.equal(v.summary, null);
  assert.ok(!JSON.stringify(v).includes('tired today'));
});

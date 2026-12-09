import { expect, test } from 'vitest';

import { approve, stage, vote } from '../src/lib/server/webinar.ts';
import { attendee, attendee2, fakeRest, freshKv, presenter, ROOM } from './helpers.ts';

const q = { key: 'attendee-a1:q1', text: 'Will the slides be shared?', asker: 'Ann' };

test('a presenter approves a question: kept on the server and sent to everyone on "stage"', async () => {
  const store = freshKv();
  const rest = fakeRest();
  expect((await approve(store, rest, ROOM, presenter, q)).status).toBe(200);
  expect(rest.sent).toHaveLength(1);
  const [room, msg] = rest.sent[0]!;
  expect(room).toBe(ROOM);
  expect(msg.topic).toBe('stage');
  expect(msg.to).toBeUndefined();
  expect(JSON.parse(msg.payload).text).toBe(q.text);
  // A page that joins later reads it; approving twice sends it once.
  expect((await stage(store, ROOM)).map((x) => x.key)).toEqual([q.key]);
  expect((await approve(store, rest, ROOM, presenter, q)).body.sent).toBe(false);
  expect(rest.sent).toHaveLength(1);
});

test('attendees cannot approve, and a malformed question is refused', async () => {
  const store = freshKv();
  const rest = fakeRest();
  expect((await approve(store, rest, ROOM, attendee, q)).status).toBe(403);
  expect((await approve(store, rest, ROOM, presenter, { ...q, key: 'presenter-p1:x' })).status).toBe(400);
  expect((await approve(store, rest, ROOM, presenter, { ...q, text: ' ' })).status).toBe(400);
  expect(rest.sent).toHaveLength(0);
});

test('the room not being open does not lose the approved question; other errors are thrown', async () => {
  const store = freshKv();
  expect((await approve(store, fakeRest('not_found'), ROOM, presenter, q)).status).toBe(200);
  expect(await stage(store, ROOM)).toHaveLength(1);
  await expect(approve(freshKv(), fakeRest('unauthorized'), ROOM, presenter, q)).rejects.toThrow('unauthorized');
});

test('one vote per identity, the count goes to everyone on "votes"', async () => {
  const store = freshKv();
  const rest = fakeRest();
  await approve(store, rest, ROOM, presenter, q);
  expect((await vote(store, rest, ROOM, attendee, { key: q.key })).body).toEqual({ key: q.key, votes: 1 });
  expect((await vote(store, rest, ROOM, attendee, { key: q.key })).status).toBe(409);
  expect((await vote(store, rest, ROOM, attendee2, { key: q.key })).body).toEqual({ key: q.key, votes: 2 });
  expect((await vote(store, rest, ROOM, attendee2, { key: 'attendee-a9:nope' })).status).toBe(404);
  expect(rest.sent.filter(([, m]) => m.topic === 'votes').map(([, m]) => JSON.parse(m.payload).votes)).toEqual([1, 2]);
  expect((await stage(store, ROOM))[0]!.votes).toBe(2);
});

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { attendee, attendee2, fakeRest, freshKv, presenter, request } from './helpers';
import { GET as getStage, POST as approve } from '../app/api/stage/route';
import { POST as vote } from '../app/api/vote/route';

const q = { key: 'attendee-a1:q1', text: 'Will the slides be shared?', asker: 'Ann' };

beforeEach(() => void freshKv());

test('a presenter approves a question: kept on the server and sent to everyone on "stage"', async () => {
  const rest = fakeRest();
  const res = await approve(request('/api/stage', presenter, q));
  assert.equal(res.status, 200);
  assert.equal(rest.sent.length, 1);
  const [room, msg] = rest.sent[0] as [string, { topic: string; payload: string; to?: string[] }];
  assert.equal(room, 'webinar-test');
  assert.equal(msg.topic, 'stage');
  assert.equal(msg.to, undefined);
  assert.equal(JSON.parse(msg.payload).text, q.text);
  // A page that joins later reads it.
  const late = await (await getStage(request('/api/stage', attendee, undefined, 'GET'))).json();
  assert.deepEqual(late.questions.map((x: { key: string }) => x.key), [q.key]);
  // Approving twice sends it once.
  await approve(request('/api/stage', presenter, q));
  assert.equal(rest.sent.length, 1);
});

test('attendees cannot approve, and a malformed question is refused', async () => {
  const rest = fakeRest();
  assert.equal((await approve(request('/api/stage', attendee, q))).status, 403);
  assert.equal((await approve(request('/api/stage', null, q))).status, 401);
  assert.equal((await approve(request('/api/stage', presenter, { ...q, key: 'presenter-p1:x' }))).status, 400);
  assert.equal((await approve(request('/api/stage', presenter, { ...q, text: '' }))).status, 400);
  assert.equal(rest.sent.length, 0);
});

test('the room not being open does not lose the approved question', async () => {
  fakeRest('not_found');
  assert.equal((await approve(request('/api/stage', presenter, q))).status, 200);
  const late = await (await getStage(request('/api/stage', attendee, undefined, 'GET'))).json();
  assert.equal(late.questions.length, 1);
});

test('one vote per identity, the count goes to everyone on "votes"', async () => {
  const rest = fakeRest();
  await approve(request('/api/stage', presenter, q));
  assert.deepEqual(await (await vote(request('/api/vote', attendee, { key: q.key }))).json(), { key: q.key, votes: 1 });
  assert.equal((await vote(request('/api/vote', attendee, { key: q.key }))).status, 409);
  assert.deepEqual(await (await vote(request('/api/vote', attendee2, { key: q.key }))).json(), { key: q.key, votes: 2 });
  assert.equal((await vote(request('/api/vote', attendee2, { key: 'attendee-a9:nope' }))).status, 404);
  const votes = rest.sent.filter(([, m]) => (m as { topic: string }).topic === 'votes').map(([, m]) => JSON.parse((m as { payload: string }).payload).votes);
  assert.deepEqual(votes, [1, 2]);
  const late = await (await getStage(request('/api/stage', attendee, undefined, 'GET'))).json();
  assert.equal(late.questions[0].votes, 2);
});

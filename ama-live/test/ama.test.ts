import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { freshKv, request, standInRest, viewer } from './helpers';
import { GET as me } from '../app/api/me/route';
import { POST as token } from '../app/api/token/route';
import { GET as board, POST as ask } from '../app/api/questions/route';
import { POST as vote } from '../app/api/questions/vote/route';
import { POST as signIn } from '../app/api/staff/route';
import { POST as staffToken } from '../app/api/staff/token/route';
import { GET as staffQuestions } from '../app/api/staff/questions/route';
import { POST as review } from '../app/api/staff/review/route';
import { POST as show } from '../app/api/staff/show/route';
import { POST as end } from '../app/api/staff/end/route';
import { GET as healthz } from '../app/healthz/route';

let calls: unknown[][];
beforeEach(() => {
  freshKv();
  calls = standInRest();
});

const A = viewer(1);
const B = viewer(2);

async function asked(text = 'What was your first job?', who = A): Promise<string> {
  const res = await ask(request('/api/questions', { viewer: who, body: { name: 'Ana', text } }));
  assert.equal(res.status, 200);
  return ((await res.json()) as { id: string }).id;
}
async function approved(text?: string): Promise<string> {
  const id = await asked(text);
  assert.equal((await review(request('/api/staff/review', { staff: true, body: { id, approve: true } }))).status, 200);
  return id;
}
const publicBoard = async () => (await board()).json();

test('a viewer gets an id cookie and a watch-only token', async () => {
  assert.match((await me(request('/api/me', { method: 'GET' }))).headers.get('set-cookie') ?? '', /^ama-live-viewer=v-/);
  assert.equal((await token(request('/api/token'))).status, 401);
  const { claims } = decodeToken((await (await token(request('/api/token', { viewer: A }))).json()).token);
  assert.equal(claims.room, 'test-ama');
  assert.equal(claims.sub, A);
  assert.equal(claims.grants?.publish, false);
});

test('a new question is pending: not on the public board, nothing sent to the room', async () => {
  assert.equal((await ask(request('/api/questions', { body: { text: 'Hello there' } }))).status, 401);
  assert.equal((await ask(request('/api/questions', { viewer: A, body: { text: 'Hi' } }))).status, 400);
  await asked();
  assert.deepEqual((await publicBoard()).approved, []);
  assert.deepEqual(calls, []);
});

test('a viewer can have three questions waiting at most', async () => {
  for (let i = 0; i < 3; i++) await asked(`Question number ${i}`);
  assert.equal((await ask(request('/api/questions', { viewer: A, body: { text: 'One more question' } }))).status, 429);
  assert.equal((await ask(request('/api/questions', { viewer: B, body: { text: 'Mine is different' } }))).status, 200);
});

test('only staff review; approving puts it on the board and tells the pages', async () => {
  const id = await asked();
  assert.equal((await review(request('/api/staff/review', { body: { id, approve: true } }))).status, 401);
  assert.equal((await review(request('/api/staff/review', { staff: true, body: { id, approve: true } }))).status, 200);
  assert.deepEqual(calls, [['sendMessage', 'test-ama', { topic: 'questions', payload: '{"changed":true}' }]]);
  const b = await publicBoard();
  assert.equal(b.approved[0].text, 'What was your first job?');
  assert.equal('author' in b.approved[0], false);
  assert.equal((await review(request('/api/staff/review', { staff: true, body: { id, approve: false } }))).status, 404);
});

test('a rejected question never reaches the board', async () => {
  const id = await asked();
  await review(request('/api/staff/review', { staff: true, body: { id, approve: false } }));
  assert.deepEqual((await publicBoard()).approved, []);
  assert.deepEqual(calls, []);
});

test('one vote per viewer per approved question, and the board sorts by votes', async () => {
  const first = await approved('First question here');
  const second = await approved('Second question here');
  const pending = await asked('Still pending one');
  assert.equal((await vote(request('/api/questions/vote', { viewer: A, body: { id: pending } }))).status, 404);
  assert.deepEqual(await (await vote(request('/api/questions/vote', { viewer: A, body: { id: second } }))).json(), { votes: 1 });
  assert.equal((await vote(request('/api/questions/vote', { viewer: A, body: { id: second } }))).status, 409);
  await vote(request('/api/questions/vote', { viewer: B, body: { id: second } }));
  await vote(request('/api/questions/vote', { viewer: B, body: { id: first } }));
  const b = await publicBoard();
  assert.deepEqual(b.approved.map((q: { id: string; votes: number }) => [q.id, q.votes]), [[second, 2], [first, 1]]);
  assert.deepEqual((await (await me(request('/api/me', { viewer: A, method: 'GET' }))).json()).voted, [second]);
});

test('put on screen: one server message with the card, the previous one is answered', async () => {
  const first = await approved('First question here');
  const second = await approved('Second question here');
  calls.length = 0;
  assert.equal((await show(request('/api/staff/show', { body: { id: first } }))).status, 401);
  const res = await show(request('/api/staff/show', { staff: true, body: { id: first } }));
  assert.equal((await res.json()).current.text, 'First question here');
  assert.deepEqual(calls[0], ['sendMessage', 'test-ama', { topic: 'question', payload: JSON.stringify({ question: { id: first, text: 'First question here', name: 'Ana', votes: 0, state: 'approved' } }) }]);
  assert.equal((await publicBoard()).current.id, first);

  await show(request('/api/staff/show', { staff: true, body: { id: second } }));
  const all = (await (await staffQuestions(request('/api/staff/questions', { staff: true, method: 'GET' }))).json()).questions;
  assert.equal(all.find((q: { id: string }) => q.id === first).state, 'answered');

  await show(request('/api/staff/show', { staff: true, body: { id: null } }));
  assert.equal((await publicBoard()).current, null);
});

test('a pending question cannot go on screen', async () => {
  const id = await asked();
  assert.equal((await show(request('/api/staff/show', { staff: true, body: { id } }))).status, 404);
});

test('an empty room does not fail putting a question on screen', async () => {
  const id = await approved();
  calls = standInRest({ code: 'not_found' });
  assert.equal((await show(request('/api/staff/show', { staff: true, body: { id } }))).status, 200);
});

test('staff sign in, get the guest token, and end the session by closing the room', async () => {
  assert.equal((await signIn(request('/api/staff', { body: { passcode: 'nope' } }))).status, 403);
  assert.match((await signIn(request('/api/staff', { body: { passcode: 'correct-horse-battery' } }))).headers.get('set-cookie') ?? '', /^ama-live-staff=/);
  assert.equal((await staffToken(request('/api/staff/token'))).status, 401);
  const { claims } = decodeToken((await (await staffToken(request('/api/staff/token', { staff: true }))).json()).token);
  assert.equal(claims.sub, 'guest');
  assert.deepEqual(claims.grants?.sources, ['camera', 'microphone']);
  assert.equal((await end(request('/api/staff/end'))).status, 401);
  assert.equal((await end(request('/api/staff/end', { staff: true }))).status, 200);
  assert.deepEqual(calls.at(-1), ['close', 'test-ama']);
});

test('GET /healthz answers without settings', async () => {
  assert.equal((await healthz()).status, 200);
});

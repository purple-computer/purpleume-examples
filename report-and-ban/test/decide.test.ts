import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken, signWebhook } from '@purpleume/server';

import { ana, bo, dee, fakeRest, freshKv, request, staff } from './helpers';
import { POST as decide } from '../app/api/cases/decide/route';
import { GET as cases } from '../app/api/cases/route';
import { POST as report } from '../app/api/report/route';
import { POST as signIn } from '../app/api/staff/sign-in/route';
import { POST as token } from '../app/api/token/route';
import { POST as webhook } from '../app/api/webhooks/purpleume/route';
import { getCase } from '../lib/reports';
import type { MemoryKv } from '../lib/kv';

let kv: MemoryKv;
beforeEach(() => void (kv = freshKv()));
const room = { lobby: ['u-ana', 'u-bo', 'u-dee'], 'book-club': ['u-bo', 'u-dee'] };

async function reported() {
  await report(request('/api/report', ana, { room: 'lobby', identity: 'u-dee', reason: 'harassment' }));
  await report(request('/api/report', bo, { room: 'book-club', identity: 'u-dee', reason: 'spam' }));
}

test('Ban removes the person with ban from every room of the case, and no room gives them a token', async () => {
  const rest = fakeRest(room);
  await reported();
  assert.equal((await token(request('/api/token', dee, { room: 'lobby' }))).status, 200);
  const res = await decide(request('/api/cases/decide', staff, { identity: 'u-dee', decision: 'ban', days: 7 }));
  assert.equal(res.status, 200);
  assert.deepEqual(rest.calls, [
    ['remove', 'lobby', 'u-dee', { ban: true }],
    ['remove', 'book-club', 'u-dee', { ban: true }],
  ]);
  const refused = await token(request('/api/token', dee, { room: 'a-room-never-reported' }));
  assert.equal(refused.status, 403);
  const until = (await refused.json()).until;
  assert.ok(Math.abs(until - (Date.now() + 7 * 86_400_000)) < 5000);
  const list = (await (await cases(request('/api/cases', staff, undefined, 'GET'))).json()).cases;
  assert.equal(list[0].status, 'closed');
  assert.equal(list[0].blockedUntil, until);
});

test('a ban holds even when the person already left the rooms', async () => {
  fakeRest(room, 'not_found');
  await reported();
  assert.equal((await decide(request('/api/cases/decide', staff, { identity: 'u-dee', decision: 'ban' }))).status, 200);
  assert.equal((await token(request('/api/token', dee, { room: 'lobby' }))).status, 403);
});

test('Warn sends a message to that person only; Dismiss closes the case without a ban', async () => {
  const rest = fakeRest(room);
  await reported();
  await decide(request('/api/cases/decide', staff, { identity: 'u-dee', decision: 'warn' }));
  assert.deepEqual(rest.calls.map((c) => [c[0], c[1], (c[2] as { to: string[] }).to, (c[2] as { topic: string }).topic]), [
    ['sendMessage', 'lobby', ['u-dee'], 'warning'],
    ['sendMessage', 'book-club', ['u-dee'], 'warning'],
  ]);
  await decide(request('/api/cases/decide', staff, { identity: 'u-dee', decision: 'dismiss' }));
  assert.equal((await token(request('/api/token', dee, { room: 'lobby' }))).status, 200);
  assert.deepEqual((await getCase(kv, 'u-dee'))!.decisions.map((d) => d.decision), ['warn', 'dismiss']);
});

test('only staff review and decide; the staff passcode is checked', async () => {
  fakeRest(room);
  await reported();
  assert.equal((await cases(request('/api/cases', ana, undefined, 'GET'))).status, 403);
  assert.equal((await decide(request('/api/cases/decide', ana, { identity: 'u-dee', decision: 'ban' }))).status, 403);
  assert.equal((await decide(request('/api/cases/decide', staff, { identity: 'u-nobody', decision: 'ban' }))).status, 404);
  assert.equal((await signIn(request('/api/staff/sign-in', null, { passcode: 'wrong' }))).status, 403);
  const ok = await signIn(request('/api/staff/sign-in', ana, { passcode: 'review desk 2026 open' }));
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie') ?? '', /^report-and-ban=/);
});

test('the token: identity from the session, short ttl, camera and microphone only', async () => {
  const { claims } = decodeToken((await (await token(request('/api/token', ana, { room: 'lobby' }))).json()).token);
  assert.equal(claims.sub, 'u-ana');
  assert.equal(claims.name, 'Ana');
  assert.equal(claims.exp - claims.iat, 600);
  assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'] });
  assert.equal((await token(request('/api/token', ana, { room: 'Bad Room!' }))).status, 400);
  assert.equal((await token(request('/api/token', null, { room: 'lobby' }))).status, 401);
});

test('webhook: participant.left with banned is recorded on the case; bad signatures are refused', async () => {
  const SECRET = 'whsec_' + 'test'.repeat(8);
  process.env.PURPLEUME_WEBHOOK_SECRET = SECRET;
  fakeRest(room);
  await reported();
  const created = Math.floor(Date.now() / 1000);
  const event = { id: 'evt_00000000000000000000000001', type: 'participant.left', created, region: 'global', project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE', apiVersion: '2026-11-15', data: { room: { name: 'lobby', sid: 'rm_1' }, participant: { sid: 'pa_1', identity: 'u-dee' }, reason: 'banned' } };
  const body = JSON.stringify(event);
  const send = (b: string, sig = signWebhook(body, SECRET, created)) => webhook(new Request('http://localhost/api/webhooks/purpleume', { method: 'POST', headers: { 'Purpleume-Signature': sig, 'Purpleume-Event-Id': event.id }, body: b }));
  assert.equal((await send(body.replace('u-dee', 'u-ana'))).status, 400);
  assert.equal((await send(body)).status, 200);
  assert.equal((await send(body)).status, 200);
  assert.deepEqual((await getCase(kv, 'u-dee'))!.removals, [{ room: 'lobby', reason: 'banned', at: created }]);
});

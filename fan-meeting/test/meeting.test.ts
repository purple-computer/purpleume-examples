import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { freshKv, request, standInRest } from './helpers';
import type { MemoryKv } from '../lib/kv';
import { issueTickets, JOIN_WINDOW_MS, tick, ticketById, type Ticket } from '../lib/meeting';
import { POST as redeem } from '../app/api/redeem/route';
import { GET as turn } from '../app/api/turn/route';
import { POST as token } from '../app/api/token/route';
import { POST as signIn } from '../app/api/host/route';
import { POST as hostToken } from '../app/api/host/token/route';
import { GET as hostState } from '../app/api/host/state/route';
import { GET as listTickets, POST as issue } from '../app/api/host/tickets/route';
import { POST as control } from '../app/api/host/control/route';
import { GET as healthz } from '../app/healthz/route';

let kv: MemoryKv;
let rest: ReturnType<typeof standInRest>;
beforeEach(() => {
  kv = freshKv();
  rest = standInRest();
});

async function queuedTickets(n: number, seconds = 60): Promise<Ticket[]> {
  const tickets = await issueTickets(kv, n, seconds);
  for (const [i, t] of tickets.entries()) {
    const res = await redeem(request('/api/redeem', { body: { code: t.code, name: `Fan ${i + 1}` } }));
    assert.equal(res.status, 200);
  }
  return tickets;
}
const status = async (t: Ticket) => (await ticketById(kv, t.id))!.status;

test('redeeming checks the code and sets the ticket cookie', async () => {
  const [t] = await issueTickets(kv, 1, 60);
  assert.equal((await redeem(request('/api/redeem', { body: { code: 'not-a-code', name: 'Ana' } }))).status, 404);
  assert.equal((await redeem(request('/api/redeem', { body: { code: t.code } }))).status, 400);
  const res = await redeem(request('/api/redeem', { body: { code: t.code, name: 'Ana' } }));
  assert.match(res.headers.get('set-cookie') ?? '', new RegExp(`^fan-meeting-ticket=${t.code};`));
  assert.equal(await status(t), 'queued');
  // The same ticket again: still one place in the queue.
  await redeem(request('/api/redeem', { body: { code: t.code, name: 'Ana' } }));
  assert.deepEqual(await kv.list('queue'), [t.id]);
});

test('no token before your turn; at your turn a short token with the ticket identity, moderated', async () => {
  const [first, second] = await queuedTickets(2);
  assert.equal((await token(request('/api/token'))).status, 401);
  assert.equal((await token(request('/api/token', { ticket: first.code }))).status, 403);
  await tick(kv);
  assert.equal(await status(first), 'called');
  const { claims } = decodeToken((await (await token(request('/api/token', { ticket: first.code }))).json()).token);
  assert.equal(claims.room, 'test-meet');
  assert.equal(claims.sub, `fan-${first.id}`);
  assert.equal(claims.name, 'Fan 1');
  assert.equal(claims.moderation, true);
  assert.equal(claims.exp - claims.iat, 60);
  assert.equal((await token(request('/api/token', { ticket: second.code }))).status, 403);
});

test('the countdown starts when the fan is in the room, with one message to both pages', async () => {
  const [t] = await queuedTickets(1, 30);
  await tick(kv, 1_000);
  await tick(kv, 4_000);
  assert.equal(await status(t), 'called');
  rest.inRoom.push(`fan-${t.id}`);
  const live = await tick(kv, 8_000);
  assert.equal(live?.status, 'live');
  assert.equal(live?.endsAt, 38_000);
  assert.deepEqual(rest.calls.at(-1), ['sendMessage', 'test-meet', { topic: 'turn', payload: JSON.stringify({ fan: `fan-${t.id}`, endsAt: 38_000 }) }]);
});

test('time up: the fan is removed with a ban, the ticket is used, and the next fan is called', async () => {
  const [first, second] = await queuedTickets(2, 30);
  rest.inRoom.push(`fan-${first.id}`);
  await tick(kv, 0);
  await tick(kv, 3_000); // live until 33_000
  assert.equal((await tick(kv, 32_000))?.id, first.id);
  const next = await tick(kv, 33_000);
  assert.deepEqual(rest.calls.find((c) => c[0] === 'remove'), ['remove', 'test-meet', `fan-${first.id}`, { ban: true }]);
  assert.equal(await status(first), 'used');
  assert.equal(next?.id, second.id);
  assert.equal(await status(second), 'called');
  assert.equal((await token(request('/api/token', { ticket: first.code }))).status, 403);
});

test('a fan who does not join in time keeps the ticket, and the next fan is called', async () => {
  const [first, second] = await queuedTickets(2);
  await tick(kv, 0);
  const next = await tick(kv, JOIN_WINDOW_MS + 5_000);
  assert.equal(await status(first), 'unused');
  assert.equal(next?.id, second.id);
  // They can queue again with the same ticket.
  assert.equal((await redeem(request('/api/redeem', { body: { code: first.code, name: 'Fan 1' } }))).status, 200);
  assert.equal(await status(first), 'queued');
});

test('a paused queue calls nobody; End this turn now removes the fan', async () => {
  const [t] = await queuedTickets(1);
  assert.equal((await control(request('/api/host/control', { body: { action: 'pause' } }))).status, 401);
  await control(request('/api/host/control', { host: true, body: { action: 'pause' } }));
  assert.equal(await tick(kv), null);
  await control(request('/api/host/control', { host: true, body: { action: 'resume' } }));
  assert.equal((await tick(kv))?.id, t.id);
  assert.equal((await control(request('/api/host/control', { host: true, body: { action: 'end' } }))).status, 200);
  assert.deepEqual(rest.calls.at(-1), ['remove', 'test-meet', `fan-${t.id}`, { ban: true }]);
  assert.equal(await status(t), 'used');
});

test('the fan page sees its place and its turn', async () => {
  const [first, second] = await queuedTickets(2);
  assert.equal((await turn(request('/api/turn', { method: 'GET' }))).status, 401);
  const a = await (await turn(request('/api/turn', { method: 'GET', ticket: first.code }))).json();
  assert.equal(a.status, 'called'); // the poll itself moved the event on
  const b = await (await turn(request('/api/turn', { method: 'GET', ticket: second.code }))).json();
  assert.deepEqual([b.status, b.position], ['queued', 1]);
});

test('staff: sign in, talent token, issue and list tickets, state', async () => {
  assert.equal((await signIn(request('/api/host', { body: { passcode: 'nope' } }))).status, 403);
  assert.equal((await hostToken(request('/api/host/token'))).status, 401);
  const { claims } = decodeToken((await (await hostToken(request('/api/host/token', { host: true }))).json()).token);
  assert.equal(claims.sub, 'talent');
  assert.equal((await issue(request('/api/host/tickets', { body: { count: 2, turnSeconds: 60 } }))).status, 401);
  assert.equal((await issue(request('/api/host/tickets', { host: true, body: { count: 2, turnSeconds: 5 } }))).status, 400);
  assert.deepEqual(await (await issue(request('/api/host/tickets', { host: true, body: { count: 2, turnSeconds: 60 } }))).json(), { issued: 2 });
  const list = (await (await listTickets(request('/api/host/tickets', { host: true, method: 'GET' }))).json()).tickets;
  assert.equal(list.length, 2);
  assert.match(list[0].link, /^http:\/\/localhost\/\?code=[0-9a-f-]{36}$/);
  const s = await (await hostState(request('/api/host/state', { host: true, method: 'GET' }))).json();
  assert.deepEqual([s.current, s.queued, s.paused], [null, [], false]);
});

test('GET /healthz answers without settings', async () => {
  assert.equal((await healthz()).status, 200);
});

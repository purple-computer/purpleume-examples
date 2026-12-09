import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { freshKv, hostCookie, interpreter, request, standInRest } from './helpers';
import { advance, callById, OFFER_MS } from '../lib/calls';
import type { MemoryKv } from '../lib/kv';
import { POST as signIn } from '../app/api/host/route';
import { POST as createCall } from '../app/api/calls/route';
import { POST as callToken } from '../app/api/calls/token/route';
import { POST as status } from '../app/api/calls/status/route';
import { POST as requestInterpreter } from '../app/api/calls/interpreter/route';
import { POST as releaseRoute } from '../app/api/calls/release/route';
import { POST as availability } from '../app/api/interpreter/availability/route';
import { GET as inbox } from '../app/api/interpreter/inbox/route';
import { POST as answer } from '../app/api/interpreter/answer/route';
import { POST as interpreterTokenRoute } from '../app/api/interpreter/token/route';
import { POST as leave } from '../app/api/interpreter/leave/route';
import { GET as healthz } from '../app/healthz/route';

let kv: MemoryKv;
let rest: ReturnType<typeof standInRest>;
beforeEach(() => {
  kv = freshKv();
  rest = standInRest();
});

async function newCall(): Promise<{ id: string; code: string }> {
  const res = await createCall(request('/api/calls', { cookie: hostCookie() }));
  const { id, guestLink } = (await res.json()) as { id: string; guestLink: string };
  return { id, code: guestLink.split('/call/')[1] };
}
async function available(name: string, pairs: string[]): Promise<string> {
  const cookie = await interpreter(name, pairs);
  await availability(request('/api/interpreter/availability', { cookie, body: { available: true } }));
  return cookie;
}
const offerOf = async (cookie: string) => (await (await inbox(request('/api/interpreter/inbox', { cookie, method: 'GET' }))).json()).offer;

test('only the host starts calls; host and guest get tokens for the call room', async () => {
  assert.equal((await signIn(request('/api/host', { body: { passcode: 'nope' } }))).status, 403);
  assert.equal((await createCall(request('/api/calls'))).status, 401);
  const { id, code } = await newCall();
  const host = decodeToken((await (await callToken(request('/api/calls/token', { cookie: hostCookie(), body: { id } }))).json()).token).claims;
  assert.deepEqual([host.room, host.sub], [`test-call-${id}`, 'host']);
  assert.equal((await callToken(request('/api/calls/token', { body: { id } }))).status, 404); // the id alone is not enough
  assert.equal((await callToken(request('/api/calls/token', { body: { code } }))).status, 400); // no name
  const guest = decodeToken((await (await callToken(request('/api/calls/token', { body: { code, name: 'Rosa' } }))).json()).token).claims;
  assert.deepEqual([guest.room, guest.sub, guest.name], [`test-call-${id}`, 'guest', 'Rosa']);
});

test('a request goes to the first available interpreter for the pair, and the callers are told', async () => {
  const { code } = await newCall();
  await available('Kenji', ['en-es']); // wrong pair
  const yuki = await available('Yuki', ['en-ja']);
  assert.equal((await requestInterpreter(request('/api/calls/interpreter', { body: { code, pair: 'xx' } }))).status, 400);
  assert.deepEqual(await (await requestInterpreter(request('/api/calls/interpreter', { body: { code, pair: 'en-ja' } }))).json(), { status: 'offered' });
  assert.deepEqual(rest.calls.at(-1)?.slice(0, 2), ['sendMessage', `test-call-${(await callById(kv, await kv.get<string>(`code:${code}`)))!.id}`]);
  assert.equal((await offerOf(yuki)).pair, 'en-ja');
  assert.equal((await requestInterpreter(request('/api/calls/interpreter', { body: { code, pair: 'en-ja' } }))).status, 409);
});

test('an interpreter who is away is not offered anything; the request waits', async () => {
  const { code } = await newCall();
  await interpreter('Yuki', ['en-ja']); // signed in, not available
  assert.deepEqual(await (await requestInterpreter(request('/api/calls/interpreter', { body: { code, pair: 'en-ja' } }))).json(), { status: 'searching' });
});

test('accepting gives a token for the running room, marks the interpreter busy, tells the callers', async () => {
  const { id, code } = await newCall();
  const yuki = await available('Yuki', ['en-ja']);
  await requestInterpreter(request('/api/calls/interpreter', { body: { code, pair: 'en-ja' } }));
  const offer = await offerOf(yuki);
  const res = await answer(request('/api/interpreter/answer', { cookie: yuki, body: { callId: offer.callId, accept: true } }));
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, `test-call-${id}`);
  assert.match(claims.sub, /^interpreter-i-/);
  assert.equal(claims.name, 'Yuki (interpreter, en-ja)');
  const told = rest.calls.filter((c) => c[0] === 'sendMessage').at(-1)![2] as { topic: string; payload: string };
  assert.deepEqual([told.topic, JSON.parse(told.payload)], ['interpreter', { status: 'joining', name: 'Yuki', pair: 'en-ja' }]);
  // Reconnects get a fresh token; another interpreter gets none.
  assert.equal((await interpreterTokenRoute(request('/api/interpreter/token', { cookie: yuki }))).status, 200);
  const other = await available('Ana', ['en-ja']);
  assert.equal((await interpreterTokenRoute(request('/api/interpreter/token', { cookie: other }))).status, 403);
  assert.equal((await answer(request('/api/interpreter/answer', { cookie: other, body: { callId: offer.callId, accept: true } }))).status, 409);
  const s = await (await status(request('/api/calls/status', { body: { code } }))).json();
  assert.deepEqual(s.request, { pair: 'en-ja', status: 'joining', interpreter: 'Yuki' });
});

test('declined or unanswered offers move to the next interpreter', async () => {
  const { id, code } = await newCall();
  const a = await available('A', ['en-pt']);
  const b = await available('B', ['en-pt']);
  await requestInterpreter(request('/api/calls/interpreter', { body: { code, pair: 'en-pt' } }));
  assert.ok(await offerOf(a));
  await answer(request('/api/interpreter/answer', { cookie: a, body: { callId: id, accept: false } }));
  assert.equal(await offerOf(a), null);
  assert.ok(await offerOf(b));
  // B does not answer in time: nobody is left, the request searches again.
  const call = (await callById(kv, id))!;
  const later = await advance(kv, call, call.request!.offeredAt + OFFER_MS + 1);
  assert.deepEqual([later.request!.status, later.request!.declined.length], ['searching', 2]);
});

test('Done with interpreter records the minutes from joinedAt, removes them and frees them', async () => {
  const { id, code } = await newCall();
  const yuki = await available('Yuki', ['en-ja']);
  await requestInterpreter(request('/api/calls/interpreter', { body: { code, pair: 'en-ja' } }));
  const { token } = await (await answer(request('/api/interpreter/answer', { cookie: yuki, body: { callId: id, accept: true } }))).json();
  const identity = decodeToken(token).claims.sub;
  rest.inRoom.push({ identity, joinedAt: new Date(Date.now() - 4.5 * 60_000).toISOString() });
  assert.equal((await releaseRoute(request('/api/calls/release', { body: { id } }))).status, 404); // id without the host cookie
  const res = await releaseRoute(request('/api/calls/release', { cookie: hostCookie(), body: { id } }));
  assert.deepEqual((await res.json()).minutes, [{ interpreter: identity.replace('interpreter-', ''), pair: 'en-ja', minutes: 5 }]);
  assert.deepEqual(rest.calls.find((c) => c[0] === 'remove'), ['remove', `test-call-${id}`, identity]);
  const me = (await (await inbox(request('/api/interpreter/inbox', { cookie: yuki, method: 'GET' }))).json()).me;
  assert.equal(me.busy, '');
  // A new request can be made in the same call.
  assert.equal((await requestInterpreter(request('/api/calls/interpreter', { body: { code, pair: 'en-ja' } }))).status, 200);
});

test('an interpreter who leaves on their own is freed without a removal', async () => {
  const { id, code } = await newCall();
  const yuki = await available('Yuki', ['en-ja']);
  await requestInterpreter(request('/api/calls/interpreter', { body: { code, pair: 'en-ja' } }));
  await answer(request('/api/interpreter/answer', { cookie: yuki, body: { callId: id, accept: true } }));
  assert.equal((await leave(request('/api/interpreter/leave', { cookie: yuki }))).status, 200);
  assert.equal(rest.calls.some((c) => c[0] === 'remove'), false);
  assert.equal((await callById(kv, id))!.request!.status, 'done');
});

test('interpreter routes need the interpreter sign-in and at least one pair', async () => {
  assert.equal((await inbox(request('/api/interpreter/inbox', { method: 'GET' }))).status, 401);
  await assert.rejects(interpreter('X', []));
  await assert.rejects(interpreter('X', ['en-xx']));
});

test('GET /healthz answers without settings', async () => {
  assert.equal((await healthz()).status, 200);
});

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ApiError, decodeToken } from '@purpleume/server';

import { cookieOf, ctx, request, withCookie } from './helpers';
import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { endOverdue } from '../lib/close';
import { appointment } from '../lib/firm';
import { POST as signUp } from '../app/api/client/route';
import { GET as slots } from '../app/api/slots/route';
import { GET as mine, POST as book } from '../app/api/appointments/route';
import { GET as info } from '../app/api/appointments/[id]/route';
import { POST as token } from '../app/api/appointments/[id]/token/route';
import { POST as end } from '../app/api/appointments/[id]/end/route';
import { POST as firmSignIn } from '../app/api/firm/sign-in/route';
import { POST as review } from '../app/api/firm/review/route';
import { GET as today } from '../app/api/firm/today/route';

process.env.FIRM_PASSCODE = 'firm passcode for tests';

let closed: string[] = [];
let inRoom: string[] = [];
const notFound = () => new ApiError({ status: 404, code: 'not_found', message: 'no such room' });
beforeEach(() => {
  setKv(new MemoryKv());
  closed = [];
  inRoom = [];
  setRest({
    rooms: { close: async (room: string) => void closed.push(room) },
    participants: {
      listAll: async function* () {
        if (inRoom.length === 0) throw notFound();
        for (const identity of inRoom) yield { identity };
      },
    },
  } as unknown as Rest);
});

async function client(name: string): Promise<string> {
  const res = await signUp(request('/api/client', null, { name }));
  assert.equal(res.status, 201);
  return cookieOf(res);
}
async function lawyer(id: string): Promise<string> {
  const res = await firmSignIn(request('/x', null, { passcode: 'firm passcode for tests', lawyer: id }));
  assert.equal(res.status, 204);
  return cookieOf(res);
}
async function freeSlots(lawyerId: string): Promise<number[]> {
  return (await (await slots(request(`/api/slots?lawyer=${lawyerId}`, null, undefined, 'GET'))).json()).slots;
}
async function booked(c: string, lawyerId: string, area: string, start: number): Promise<string> {
  const res = await book(withCookie('/api/appointments', c, { lawyer: lawyerId, area, start, matter: 'Notice period after\nten years.' }));
  assert.equal(res.status, 201);
  return (await res.json()).id;
}
const tokenFor = (id: string, cookie: string) => token(withCookie('/x', cookie), ctx({ id }));

test('a token only for the appointment\'s client and lawyer, once confirmed, around its time', async () => {
  const ana = await client('Ana');
  const [now] = await freeSlots('okafor');
  const id = await booked(ana, 'okafor', 'Employment', now);
  assert.equal((await tokenFor(id, ana)).status, 409); // pending

  const okafor = await lawyer('okafor');
  assert.deepEqual(await (await review(withCookie('/x', okafor, { id, decision: 'confirm' }))).json(), { id, status: 'confirmed' });

  const c = decodeToken((await (await tokenFor(id, ana)).json()).token).claims;
  assert.match(c.room, /^consult-[0-9a-f]{32}$/);
  assert.match(c.sub, /^client-[0-9a-f-]{36}$/);
  assert.equal(c.name, 'Ana');
  assert.deepEqual(c.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false });
  assert.equal(c.exp - c.iat, 300);
  const l = decodeToken((await (await tokenFor(id, okafor)).json()).token).claims;
  assert.equal(l.room, c.room);
  assert.equal(l.sub, 'lawyer-okafor');

  // Anyone else: another client, another lawyer of the firm, nobody signed in.
  assert.equal((await tokenFor(id, await client('Bo'))).status, 404);
  assert.equal((await tokenFor(id, await lawyer('reyes'))).status, 404);
  assert.equal((await token(request('/x', null), ctx({ id }))).status, 404);
  assert.equal((await info(withCookie('/x', await client('Cy'), undefined, 'GET'), ctx({ id }))).status, 404);
});

test('too early, booked twice, declined', async () => {
  const ana = await client('Ana');
  const later = (await freeSlots('lindqvist')).at(-1)!;
  const id = await booked(ana, 'lindqvist', 'Family', later);
  assert.ok(!(await freeSlots('lindqvist')).includes(later));
  const again = await book(withCookie('/x', await client('Bo'), { lawyer: 'lindqvist', area: 'Family', start: later, matter: 'x' }));
  assert.equal(again.status, 409);
  // A lawyer who does not practise in the area, and an empty matter.
  assert.equal((await book(withCookie('/x', ana, { lawyer: 'lindqvist', area: 'Employment', start: later, matter: 'x' }))).status, 400);
  assert.equal((await book(withCookie('/x', ana, { lawyer: 'reyes', area: 'Contracts', start: later, matter: ' ' }))).status, 400);

  const staff = await lawyer('reyes'); // any member of the firm reviews
  await review(withCookie('/x', staff, { id, decision: 'confirm' }));
  assert.equal((await tokenFor(id, ana)).status, 425);

  const id2 = await booked(ana, 'reyes', 'Contracts', later);
  await review(withCookie('/x', staff, { id: id2, decision: 'decline' }));
  assert.equal((await tokenFor(id2, ana)).status, 409);
  assert.ok((await freeSlots('reyes')).includes(later));
  assert.equal((await review(withCookie('/x', staff, { id: id2, decision: 'confirm' }))).status, 409);
  const list = (await (await mine(withCookie('/x', ana, undefined, 'GET'))).json()).appointments;
  assert.deepEqual(list.map((a: { status: string }) => a.status), ['confirmed', 'declined']);
});

test('the lawyer ends the consultation, or the slot runs out: the room is closed and no new token', async () => {
  const ana = await client('Ana');
  const okafor = await lawyer('okafor');
  const [now] = await freeSlots('okafor');
  const id = await booked(ana, 'okafor', 'Contracts', now);
  await review(withCookie('/x', okafor, { id, decision: 'confirm' }));
  const room = decodeToken((await (await tokenFor(id, ana)).json()).token).claims.room;
  assert.equal((await end(withCookie('/x', ana), ctx({ id }))).status, 403);
  assert.equal((await end(withCookie('/x', await lawyer('reyes')), ctx({ id }))).status, 403);
  assert.deepEqual(await (await end(withCookie('/x', okafor), ctx({ id }))).json(), { ended: true });
  assert.deepEqual(closed, [room]);
  assert.equal((await tokenFor(id, ana)).status, 409);

  const id2 = await booked(ana, 'reyes', 'Contracts', now);
  await review(withCookie('/x', okafor, { id: id2, decision: 'confirm' }));
  const a = (await appointment(id2))!;
  assert.equal((await endOverdue(a.end - 1)).length, 0);
  assert.equal((await endOverdue(a.end)).length, 1);
  assert.equal((await appointment(id2))?.status, 'ended');
});

test('the firm sees who has joined, and anyone else in the room', async () => {
  const ana = await client('Ana');
  const okafor = await lawyer('okafor');
  const [now] = await freeSlots('okafor');
  const id = await booked(ana, 'okafor', 'Employment', now);
  await review(withCookie('/x', okafor, { id, decision: 'confirm' }));
  const presence = async () => (await (await today(withCookie('/x', okafor, undefined, 'GET'))).json()).today[0].present;
  assert.deepEqual(await presence(), { client: false, lawyer: false, others: 0 });
  inRoom = [decodeToken((await (await tokenFor(id, ana)).json()).token).claims.sub];
  assert.deepEqual(await presence(), { client: true, lawyer: false, others: 0 });
  inRoom.push('lawyer-okafor', 'someone-else');
  assert.deepEqual(await presence(), { client: true, lawyer: true, others: 1 });
});

test('firm routes need the firm cookie', async () => {
  const ana = await client('Ana');
  assert.equal((await review(withCookie('/x', ana, { id: 'x', decision: 'confirm' }))).status, 403);
  assert.equal((await today(withCookie('/x', ana, undefined, 'GET'))).status, 403);
  assert.equal((await firmSignIn(request('/x', null, { passcode: 'nope', lawyer: 'okafor' }))).status, 403);
  assert.equal((await book(request('/x', null, {}))).status, 401);
  const forged = `legal-consultation=${Buffer.from(JSON.stringify({ role: 'lawyer', lawyer: 'okafor', exp: 9e9 })).toString('base64url')}.x`;
  assert.equal((await today(withCookie('/x', forged, undefined, 'GET'))).status, 403);
});

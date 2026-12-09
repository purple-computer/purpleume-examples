import { params, request } from './helpers';

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ApiError, decodeToken } from '@purpleume/server';

import { kv, MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { addSlots, book, listSlots, phaseOf } from '../lib/slots';
import { tick } from '../lib/tick';
import { POST as bookRoute } from '../app/api/bookings/route';
import { GET as bookingRoute } from '../app/api/bookings/[code]/route';
import { POST as parentToken } from '../app/api/bookings/[code]/token/route';
import { GET as cron } from '../app/api/cron/tick/route';
import { POST as next } from '../app/api/teacher/next/route';
import { GET as teacherSlots } from '../app/api/teacher/slots/route';
import { POST as teacherToken } from '../app/api/teacher/slots/[id]/token/route';
import { POST as signIn } from '../app/api/teacher/sign-in/route';

process.env.TEACHER_PASSCODE = 'teacher passcode for tests';
const MIN = 60_000;

let calls: string[] = [];
const fakeRest = { rooms: { close: async (room: string) => void calls.push(`close ${room}`), sendMessage: async (room: string, m: { topic: string; payload: string }) => void calls.push(`message ${room} ${m.topic} ${m.payload}`) } } as unknown as Rest;
beforeEach(() => {
  setKv(new MemoryKv());
  calls = [];
  setRest(fakeRest);
});

async function teacher(): Promise<string> {
  const res = await signIn(request('/x', [], { passcode: 'teacher passcode for tests' }));
  return res.headers.get('set-cookie')!.split(';')[0];
}
const codeOf = async (res: Response) => (await res.json()).path.slice(3);

test('a slot is booked once; the link waits before the start, mints until the end, and refuses after', async () => {
  const now = Date.now();
  const [early, open] = await addSlots(kv(), now + 5 * MIN, 1).then(async (a) => [a[0], (await addSlots(kv(), now - 3 * MIN, 1))[0]]);
  const res = await bookRoute(request('/api/bookings', [], { slotId: early.id, parentName: 'Ana', childName: 'Bo' }));
  assert.equal(res.status, 201);
  const code = await codeOf(res);
  assert.equal((await bookRoute(request('/api/bookings', [], { slotId: early.id, parentName: 'Cy', childName: 'Di' }))).status, 409);
  assert.equal((await bookingRoute(request('/x'), params({ code }))).status, 200);
  assert.equal((await parentToken(request('/x', [], {}), params({ code }))).status, 409);

  const openCode = await codeOf(await bookRoute(request('/api/bookings', [], { slotId: open.id, parentName: 'Ed', childName: 'Flo' })));
  const claims = decodeToken((await (await parentToken(request('/x', [], {}), params({ code: openCode }))).json()).token).claims;
  assert.equal(claims.room, `ptm-${open.id}`);
  assert.equal(claims.sub, `parent-${open.id}`);
  assert.equal(claims.name, 'Ed (Flo)');
  assert.ok(Math.abs(claims.exp - claims.iat - 7 * 60) <= 2, 'the token lasts until the end of the slot');
  assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });

  assert.equal((await parentToken(request('/x', [], {}), params({ code: 'x'.repeat(22) }))).status, 404);
  assert.equal((await bookRoute(request('/api/bookings', [], { slotId: open.id, parentName: '', childName: 'x' }))).status, 400);
  const [past] = await addSlots(kv(), now - 30 * MIN, 1);
  assert.deepEqual(await book(kv(), past.id, { parentName: 'G', childName: 'H' }, now), { error: 'over' });
});

test('the tick sends the two-minute warning once, then closes the room at the end; not_found is fine', async () => {
  const t0 = Date.now();
  const [slot] = await addSlots(kv(), t0, 1);
  await book(kv(), slot.id, { parentName: 'Ana', childName: 'Bo' }, t0);
  assert.deepEqual(await tick(kv(), fakeRest, t0 + 7 * MIN), { warned: [], closed: [] });
  assert.deepEqual(await tick(kv(), fakeRest, t0 + 8.5 * MIN), { warned: [slot.id], closed: [] });
  assert.deepEqual(await tick(kv(), fakeRest, t0 + 9 * MIN), { warned: [], closed: [] });
  assert.equal(calls[0], `message ptm-${slot.id} timer ${JSON.stringify({ type: 'warning', endsAt: slot.end })}`);
  assert.deepEqual(await tick(kv(), fakeRest, t0 + 10 * MIN), { warned: [], closed: [slot.id] });
  assert.deepEqual(calls.slice(1), [`close ptm-${slot.id}`]);
  assert.equal(phaseOf((await listSlots(kv()))[0], t0), 'over');

  // A slot nobody joined: the room is not open, the API answers not_found.
  const [empty] = await addSlots(kv(), t0, 1);
  await book(kv(), empty.id, { parentName: 'Cy', childName: 'Di' }, t0);
  const notFound = async () => { throw new ApiError({ status: 404, code: 'not_found', message: 'no such room' }); };
  assert.deepEqual(await tick(kv(), { rooms: { close: notFound, sendMessage: notFound } } as unknown as Rest, t0 + 11 * MIN), { warned: [], closed: [empty.id] });
});

test('Next closes the current room and lets the next family in before their start', async () => {
  const t = await teacher();
  const now = Date.now();
  const [current] = await addSlots(kv(), now - MIN, 1);
  const [later] = await addSlots(kv(), now + 20 * MIN, 1);
  await book(kv(), current.id, { parentName: 'Ana', childName: 'Bo' }, now);
  const laterCode = await codeOf(await bookRoute(request('/x', [], { slotId: later.id, parentName: 'Cy', childName: 'Di' })));
  const evening = await (await teacherSlots(request('/x', [t]))).json();
  assert.equal(evening.current, current.id);
  assert.equal(evening.next, later.id);
  assert.equal((await parentToken(request('/x', [], {}), params({ code: laterCode }))).status, 409);

  assert.deepEqual(await (await next(request('/x', [t], {}))).json(), { ended: current.id, opened: later.id });
  assert.deepEqual(calls, [`close ptm-${current.id}`]);
  assert.equal((await parentToken(request('/x', [], {}), params({ code: laterCode }))).status, 200);
  assert.equal((await teacherToken(request('/x', [t], {}), params({ id: current.id }))).status, 410);
  assert.equal(decodeToken((await (await teacherToken(request('/x', [t], {}), params({ id: later.id }))).json()).token).claims.room, `ptm-${later.id}`);
});

test('teacher routes need the teacher cookie; the cron route needs CRON_SECRET', async () => {
  const [slot] = await addSlots(kv(), Date.now(), 1);
  assert.equal((await teacherSlots(request('/x'))).status, 401);
  assert.equal((await next(request('/x', [], {}))).status, 401);
  assert.equal((await teacherToken(request('/x', [], {}), params({ id: slot.id }))).status, 401);
  const forged = `ptm-teacher=${Buffer.from(JSON.stringify({ role: 'teacher', exp: 9e9 })).toString('base64url')}.x`;
  assert.equal((await teacherSlots(request('/x', [forged]))).status, 401);
  assert.equal((await signIn(request('/x', [], { passcode: 'nope' }))).status, 403);

  delete process.env.CRON_SECRET;
  assert.equal((await cron(request('/x'))).status, 404);
  process.env.CRON_SECRET = 'cron secret for tests';
  assert.equal((await cron(request('/x'))).status, 401);
  const ok = await cron(new Request('http://localhost/x', { headers: { authorization: 'Bearer cron secret for tests' } }));
  assert.deepEqual(await ok.json(), { warned: [], closed: [] });
});

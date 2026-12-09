import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ApiError, decodeToken } from '@purpleume/server';

import { cookieOf, ctx, request, withCookie } from './helpers';
import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { checkIn, stays } from '../lib/desk';
import { GET as guestStatus, POST as ask } from '../app/api/guest/[code]/request/route';
import { POST as guestToken } from '../app/api/guest/[code]/token/route';
import { POST as signIn } from '../app/api/desk/sign-in/route';
import { POST as answer } from '../app/api/desk/answer/route';
import { POST as deskToken } from '../app/api/desk/token/route';
import { POST as end } from '../app/api/desk/end/route';
import { POST as staysRoute } from '../app/api/desk/stays/route';
import { GET as qr } from '../app/api/desk/qr/route';
import { GET as desk } from '../app/api/desk/route';

process.env.CONCIERGE_PASSCODE = 'concierge passcode for tests';

let closed: string[] = [];
beforeEach(() => {
  setKv(new MemoryKv());
  closed = [];
  setRest({ rooms: { close: async (room: string) => void closed.push(room) } } as unknown as Rest);
});

async function concierge(): Promise<string> {
  const res = await signIn(request('/api/desk/sign-in', null, { passcode: 'concierge passcode for tests' }));
  assert.equal(res.status, 204);
  return cookieOf(res);
}
async function guest(code: string, video: boolean): Promise<string> {
  const res = await ask(request(`/api/guest/${code}/request`, null, { video }), ctx({ code }));
  assert.equal(res.status, 201);
  return cookieOf(res);
}
const tokenOf = async (code: string, cookie: string) => guestToken(withCookie(`/api/guest/${code}/token`, cookie), ctx({ code }));

test('a waiting guest gets no token; once answered, a voice call allows the microphone only', async () => {
  const { code } = await checkIn('101');
  const g = await guest(code, false);
  assert.equal((await tokenOf(code, g)).status, 409);

  const c = await concierge();
  const board = await (await desk(withCookie('/api/desk', c, undefined, 'GET'))).json();
  assert.equal(board.waiting.length, 1);
  assert.equal(board.waiting[0].hotelRoom, '101');
  assert.equal((await answer(withCookie('/api/desk/answer', c, { id: board.waiting[0].id }))).status, 200);

  const status = await (await guestStatus(withCookie(`/api/guest/${code}/request`, g, undefined, 'GET'), ctx({ code }))).json();
  assert.deepEqual(status, { hotelRoom: '101', status: 'answered', video: false });

  const t = decodeToken((await (await tokenOf(code, g)).json()).token).claims;
  assert.match(t.room, /^concierge-[0-9a-f-]{36}$/);
  assert.match(t.sub, /^guest-[0-9a-f-]{36}$/);
  assert.equal(t.name, 'Room 101');
  assert.deepEqual(t.grants, { publish: true, subscribe: true, sources: ['microphone'], message: false });

  const d = decodeToken((await (await deskToken(withCookie('/api/desk/token', c))).json()).token).claims;
  assert.equal(d.room, t.room);
  assert.equal(d.sub, 'concierge');
  assert.deepEqual(d.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
});

test('a video call allows the camera; one call at a time at the desk', async () => {
  const a = await checkIn('201');
  const b = await checkIn('202');
  const ga = await guest(a.code, true);
  await guest(b.code, false);
  const c = await concierge();
  const { waiting } = await (await desk(withCookie('/api/desk', c, undefined, 'GET'))).json();
  assert.equal((await answer(withCookie('/api/desk/answer', c, { id: waiting[0].id }))).status, 200);
  assert.equal((await answer(withCookie('/api/desk/answer', c, { id: waiting[1].id }))).status, 409);
  const t = decodeToken((await (await tokenOf(a.code, ga)).json()).token).claims;
  assert.deepEqual(t.grants?.sources, ['camera', 'microphone']);
});

test('ending the call closes the room and the guest gets no new token; not_found is fine', async () => {
  const { code } = await checkIn('102');
  const g = await guest(code, true);
  const c = await concierge();
  const { waiting } = await (await desk(withCookie('/api/desk', c, undefined, 'GET'))).json();
  await answer(withCookie('/api/desk/answer', c, { id: waiting[0].id }));
  const room = decodeToken((await (await tokenOf(code, g)).json()).token).claims.room;
  assert.deepEqual(await (await end(withCookie('/api/desk/end', c))).json(), { ended: '102' });
  assert.deepEqual(closed, [room]);
  assert.equal((await tokenOf(code, g)).status, 410);
  assert.equal((await deskToken(withCookie('/api/desk/token', c))).status, 409);

  // A room that ended by itself.
  const g2 = await guest(code, false);
  const again = await (await desk(withCookie('/api/desk', c, undefined, 'GET'))).json();
  await answer(withCookie('/api/desk/answer', c, { id: again.waiting[0].id }));
  setRest({ rooms: { close: async () => { throw new ApiError({ status: 404, code: 'not_found', message: 'no such room' }); } } } as unknown as Rest);
  assert.equal((await end(withCookie('/api/desk/end', c))).status, 200);
  assert.equal((await tokenOf(code, g2)).status, 410);
});

test('checkout: the card stops working, the open call is closed, and check-in makes a new code', async () => {
  const c = await concierge();
  const { code } = await checkIn('301');
  const g = await guest(code, false);
  const { waiting } = await (await desk(withCookie('/api/desk', c, undefined, 'GET'))).json();
  await answer(withCookie('/api/desk/answer', c, { id: waiting[0].id }));

  assert.equal((await staysRoute(withCookie('/api/desk/stays', c, { hotelRoom: '301', action: 'check-out' }))).status, 200);
  assert.equal(closed.length, 1);
  assert.equal((await tokenOf(code, g)).status, 410);
  assert.equal((await ask(request(`/api/guest/${code}/request`, null, { video: false }), ctx({ code }))).status, 404);

  await staysRoute(withCookie('/api/desk/stays', c, { hotelRoom: '301', action: 'check-in' }));
  const fresh = (await stays())['301'].code;
  assert.notEqual(fresh, code);
  assert.match(fresh, /^[\w-]{24}$/);
  const svg = await qr(withCookie('/api/desk/qr?room=301', c, undefined, 'GET'));
  assert.equal(svg.headers.get('content-type'), 'image/svg+xml');
  assert.match(await svg.text(), /^<svg/);
});

test('a guest cookie works only with its own code, and desk routes need the desk cookie', async () => {
  const a = await checkIn('101');
  const b = await checkIn('102');
  const ga = await guest(a.code, true);
  const c = await concierge();
  const { waiting } = await (await desk(withCookie('/api/desk', c, undefined, 'GET'))).json();
  await answer(withCookie('/api/desk/answer', c, { id: waiting[0].id }));
  // The right request, but the code of another room.
  assert.equal((await tokenOf(b.code, ga)).status, 410);
  assert.equal((await guestToken(request(`/api/guest/${a.code}/token`, null), ctx({ code: a.code }))).status, 401);
  // One open request per browser.
  assert.equal((await ask(withCookie(`/api/guest/${a.code}/request`, ga, { video: false }), ctx({ code: a.code }))).status, 409);

  for (const route of [answer, deskToken, end, staysRoute]) assert.equal((await route(withCookie('/x', ga, {}))).status, 403);
  assert.equal((await desk(withCookie('/api/desk', ga, undefined, 'GET'))).status, 403);
  assert.equal((await signIn(request('/api/desk/sign-in', null, { passcode: 'nope' }))).status, 403);
  // A cookie that claims to be the concierge without the server's signature.
  const forged = `hotel-concierge=${Buffer.from(JSON.stringify({ role: 'concierge', exp: 9e9 })).toString('base64url')}.x`;
  assert.equal((await desk(withCookie('/api/desk', forged, undefined, 'GET'))).status, 403);
});

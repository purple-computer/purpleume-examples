import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ApiError, decodeToken, signWebhook } from '@purpleume/server';

import { cookieOf, ctx, request, withCookie } from './helpers';
import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { attendance, tour as tourById, TICKETS_PER_TOUR } from '../lib/tours';
import { handleWebhook } from '../lib/webhook';
import { POST as signIn } from '../app/api/guide/sign-in/route';
import { GET as listTours, POST as createTour } from '../app/api/guide/tours/route';
import { POST as invite } from '../app/api/guide/invite/route';
import { POST as redeem } from '../app/api/tickets/route';
import { POST as token } from '../app/api/tours/[id]/token/route';
import { GET as me } from '../app/api/tours/[id]/me/route';

process.env.GUIDE_PASSCODE = 'guide passcode for tests';

let sent: { room: string; topic?: string; payload: string; to?: readonly string[] }[] = [];
beforeEach(() => {
  setKv(new MemoryKv());
  sent = [];
  setRest({ rooms: { sendMessage: async (room: string, m: { topic?: string; payload: string; to?: string[] }) => void sent.push({ room, ...m }) } } as unknown as Rest);
});

async function guide(): Promise<string> {
  const res = await signIn(request('/x', null, { passcode: 'guide passcode for tests' }));
  assert.equal(res.status, 204);
  return cookieOf(res);
}
async function newTour(g: string, title = 'Impressionists') {
  const res = await createTour(withCookie('/x', g, { title, start: Date.now() }));
  assert.equal(res.status, 201);
  return (await tourById((await res.json()).id))!;
}
async function visitor(code: string, name = 'Ana'): Promise<string> {
  const res = await redeem(request('/api/tickets', null, { code, name }));
  assert.equal(res.status, 201);
  return cookieOf(res);
}
const claimsOf = async (id: string, cookie: string) => decodeToken((await (await token(withCookie('/x', cookie), ctx({ id }))).json()).token).claims;

test('the guide streams; a ticket holder watches and may send questions; others get nothing', async () => {
  const g = await guide();
  const t = await newTour(g);
  assert.equal(t.tickets.length, TICKETS_PER_TOUR);
  assert.match(t.tickets[0].code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);

  const gc = await claimsOf(t.id, g);
  assert.equal(gc.room, t.room);
  assert.equal(gc.sub, 'guide');
  assert.deepEqual(gc.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });

  const ana = await visitor(t.tickets[2].code.toLowerCase());
  const vc = await claimsOf(t.id, ana);
  assert.equal(vc.room, t.room);
  assert.equal(vc.sub, 'visitor-3');
  assert.equal(vc.name, 'Ana');
  assert.deepEqual(vc.grants, { publish: false, subscribe: true, sources: [], message: true });

  // A ticket of another tour, a wrong code, no ticket at all.
  const other = await newTour(g, 'Sculpture garden');
  const bo = await visitor(other.tickets[0].code);
  assert.equal((await token(withCookie('/x', bo), ctx({ id: t.id }))).status, 401);
  assert.equal((await redeem(request('/x', null, { code: 'AAAAA-BBBBB' }))).status, 404);
  assert.equal((await token(request('/x', null), ctx({ id: t.id }))).status, 401);
  assert.equal((await token(withCookie('/x', g), ctx({ id: 'nope' }))).status, 404);
});

test('an invited visitor gets the microphone (and nothing else) for the rest of the tour', async () => {
  const g = await guide();
  const t = await newTour(g);
  const ana = await visitor(t.tickets[0].code);
  const res = await invite(withCookie('/x', g, { tour: t.id, identity: 'visitor-1' }));
  assert.deepEqual(await res.json(), { invited: 'visitor-1' });
  assert.deepEqual(sent, [{ room: t.room, topic: 'invite', payload: 'speak', to: ['visitor-1'] }]);
  assert.deepEqual((await claimsOf(t.id, ana)).grants, { publish: true, subscribe: true, sources: ['microphone'], message: true });
  assert.equal((await (await me(withCookie('/x', ana, undefined, 'GET'), ctx({ id: t.id }))).json()).speaker, true);

  // The visitor left meanwhile: the invitation still holds.
  setRest({ rooms: { sendMessage: async () => { throw new ApiError({ status: 404, code: 'not_found', message: 'not in the room' }); } } } as unknown as Rest);
  const bo = await visitor(t.tickets[1].code, 'Bo');
  assert.equal((await invite(withCookie('/x', g, { tour: t.id, identity: 'visitor-2' }))).status, 200);
  assert.deepEqual((await claimsOf(t.id, bo)).grants?.sources, ['microphone']);
  // No such seat, and not the guide.
  assert.equal((await invite(withCookie('/x', g, { tour: t.id, identity: 'visitor-99' }))).status, 404);
  assert.equal((await invite(withCookie('/x', ana, { tour: t.id, identity: 'visitor-1' }))).status, 403);
});

test('staff routes need the guide cookie', async () => {
  const g = await guide();
  const t = await newTour(g);
  const ana = await visitor(t.tickets[0].code);
  assert.equal((await listTours(withCookie('/x', ana, undefined, 'GET'))).status, 403);
  assert.equal((await createTour(withCookie('/x', ana, { title: 'x', start: 1 }))).status, 403);
  assert.equal((await signIn(request('/x', null, { passcode: 'nope' }))).status, 403);
  const forged = `museum-live-tour=${Buffer.from(JSON.stringify({ role: 'guide', exp: 9e9 })).toString('base64url')}.x`;
  assert.equal((await listTours(withCookie('/x', forged, undefined, 'GET'))).status, 403);
});

const SECRET = 'whsec_' + 'test'.repeat(8);
const S0 = 1_900_000_000;
let n = 0;
function delivery(room: string, identity: string, secret = SECRET) {
  const id = `evt_${String(++n).padStart(26, '0')}`;
  const body = JSON.stringify({ id, type: 'participant.joined', created: S0, region: 'global', project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE', apiVersion: '2026-11-15', data: { room: { name: room, sid: 'rm_1' }, participant: { sid: 'pa_1', identity } } });
  return { body, headers: new Headers({ 'Purpleume-Signature': signWebhook(body, secret, S0), 'Purpleume-Event-Id': id }) };
}

test('attendance counts each visitor of a tour once, from signed webhooks', async () => {
  const now = new Date((S0 + 5) * 1000);
  const room = 'tour-abc123';
  for (const who of ['visitor-1', 'visitor-2', 'visitor-1', 'guide']) {
    const d = delivery(room, who);
    assert.equal((await handleWebhook(d.body, d.headers, SECRET, now)).status, 200);
  }
  assert.equal(await attendance(room), 2);
  const bad = delivery(room, 'visitor-3', 'whsec_' + 'nope'.repeat(8));
  assert.equal((await handleWebhook(bad.body, bad.headers, SECRET, now)).status, 400);
  const changed = delivery(room, 'visitor-4');
  assert.equal((await handleWebhook(changed.body.replace('visitor-4', 'visitor-5'), changed.headers, SECRET, now)).status, 400);
  const repeat = delivery(room, 'visitor-6');
  await handleWebhook(repeat.body, repeat.headers, SECRET, now);
  assert.equal((await handleWebhook(repeat.body, repeat.headers, SECRET, now)).note, 'duplicate');
  assert.equal(await attendance(room), 3);
});

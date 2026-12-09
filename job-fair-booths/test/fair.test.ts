import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ApiError, decodeToken, signWebhook } from '@purpleume/server';

import { cookieOf, request, withCookie } from './helpers';
import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { expire } from '../lib/talks';
import { handleWebhook } from '../lib/webhook';
import { POST as signUp } from '../app/api/candidate/route';
import { GET as hall } from '../app/api/hall/route';
import { POST as lines } from '../app/api/lines/route';
import { POST as talkToken } from '../app/api/talk/token/route';
import { POST as signIn } from '../app/api/recruiter/sign-in/route';
import { GET as consoleRoute } from '../app/api/recruiter/route';
import { POST as next } from '../app/api/recruiter/next/route';
import { POST as recruiterToken } from '../app/api/recruiter/token/route';
import { POST as notes } from '../app/api/recruiter/notes/route';
import { POST as end } from '../app/api/recruiter/end/route';
import { GET as exportCsv } from '../app/api/recruiter/export/route';

process.env.RECRUITER_PASSCODE = 'recruiter passcode for tests';

let closed: string[] = [];
beforeEach(() => {
  setKv(new MemoryKv());
  closed = [];
  setRest({ rooms: { close: async (room: string) => void closed.push(room) } } as unknown as Rest);
});

async function candidate(name: string, ...booths: string[]): Promise<string> {
  const res = await signUp(request('/api/candidate', null, { name, field: 'Computer science' }));
  assert.equal(res.status, 201);
  const c = cookieOf(res);
  for (const booth of booths) assert.equal((await lines(withCookie('/api/lines', c, { booth }))).status, 200);
  return c;
}
async function recruiter(name: string, booth: string): Promise<string> {
  const res = await signIn(request('/api/recruiter/sign-in', null, { passcode: 'recruiter passcode for tests', name, booth }));
  assert.equal(res.status, 204);
  return cookieOf(res);
}
const get = (route: (r: Request) => Promise<Response>, c: string, path = '/x') => route(withCookie(path, c, undefined, 'GET')).then((r) => r.json());

test('standing in line gives no token; Call next starts a talk in a room of its own for both', async () => {
  const ana = await candidate('Ana', 'lumen');
  assert.equal((await talkToken(withCookie('/api/talk/token', ana))).status, 409);
  const kim = await recruiter('Kim', 'lumen');
  const { talk } = await (await next(withCookie('/x', kim))).json();
  assert.equal(talk.candidate, 'Ana');
  assert.ok(talk.endsAt - Date.now() > 9 * 60_000); // Lumen's talks last 10 minutes

  const c = decodeToken((await (await talkToken(withCookie('/x', ana))).json()).token).claims;
  assert.match(c.room, /^talk-[0-9a-f-]{36}$/);
  assert.match(c.sub, /^candidate-/);
  assert.deepEqual(c.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  const r = decodeToken((await (await recruiterToken(withCookie('/x', kim))).json()).token).claims;
  assert.equal(r.room, c.room);
  assert.match(r.sub, /^recruiter-/);
  // Ana left Lumen's line when she was called.
  const h = await get(hall, ana);
  assert.equal(h.booths.find((b: { id: string }) => b.id === 'lumen').place, 0);
  assert.equal(h.talk.company, 'Lumen Health Data');
});

test('a candidate talking at another booth is skipped and keeps the place', async () => {
  await candidate('Ana', 'northwind', 'lumen');
  await candidate('Bo', 'lumen');
  const kim = await recruiter('Kim', 'northwind');
  assert.equal((await (await next(withCookie('/x', kim))).json()).talk.candidate, 'Ana');
  const lee = await recruiter('Lee', 'lumen');
  assert.equal((await (await next(withCookie('/x', lee))).json()).talk.candidate, 'Bo');
  assert.deepEqual((await get(consoleRoute, lee)).line, [{ name: 'Ana', field: 'Computer science', inTalk: true }]);
  // A recruiter in a talk cannot call another candidate.
  assert.equal((await next(withCookie('/x', lee))).status, 409);
  // Nobody else can talk now: Ana is busy at Northwind.
  await end(withCookie('/x', lee));
  assert.equal((await next(withCookie('/x', lee))).status, 409);
  await end(withCookie('/x', kim));
  assert.equal((await (await next(withCookie('/x', lee))).json()).talk.candidate, 'Ana');
});

test('ending a talk, or running over the booth limit, closes its room; the candidate gets no new token', async () => {
  const ana = await candidate('Ana', 'harbor');
  const bo = await candidate('Bo', 'harbor');
  const kim = await recruiter('Kim', 'harbor');
  await next(withCookie('/x', kim));
  const room = decodeToken((await (await recruiterToken(withCookie('/x', kim))).json()).token).claims.room;
  assert.deepEqual(await (await end(withCookie('/x', kim))).json(), { ended: 'Ana' });
  assert.deepEqual(closed, [room]);
  assert.equal((await talkToken(withCookie('/x', ana))).status, 409);

  await next(withCookie('/x', kim)); // Bo, five minutes at Harbor
  assert.equal((await expire(Date.now() + 4 * 60_000)).length, 0);
  // A room that ended by itself: not_found is fine.
  setRest({ rooms: { close: async () => { throw new ApiError({ status: 404, code: 'not_found', message: 'no such room' }); } } } as unknown as Rest);
  assert.equal((await expire(Date.now() + 5 * 60_000 + 1)).length, 1);
  assert.equal((await talkToken(withCookie('/x', bo))).status, 409);
  assert.equal((await get(consoleRoute, kim)).talk, null);
});

test('notes are saved by the talk\'s recruiter only, and exported as CSV', async () => {
  await candidate('Ana "A"', 'lumen');
  const kim = await recruiter('Kim', 'lumen');
  const lee = await recruiter('Lee', 'lumen');
  const { talk } = await (await next(withCookie('/x', kim))).json();
  assert.equal((await notes(withCookie('/x', kim, { talk: talk.id, notes: 'Strong SQL.\nFollow up.' }))).status, 200);
  assert.equal((await notes(withCookie('/x', lee, { talk: talk.id, notes: 'mine now' }))).status, 404);
  await end(withCookie('/x', kim));
  const csv = await (await exportCsv(withCookie('/x', lee, undefined, 'GET'))).text();
  assert.match(csv, /"Kim","Ana ""A""","Computer science","Strong SQL\.\nFollow up\."$/);
});

test('three lines at most per candidate', async () => {
  const ana = await candidate('Ana', 'northwind', 'lumen', 'harbor');
  const fourth = await lines(withCookie('/api/lines', ana, { booth: 'aster' }));
  assert.equal(fourth.status, 409);
  assert.equal((await fourth.json()).error, 'you can stand in 3 lines at a time');
  // Joining a line again changes nothing; leaving one frees a place.
  assert.equal((await lines(withCookie('/api/lines', ana, { booth: 'harbor' }))).status, 200);
  assert.equal((await lines(withCookie('/api/lines', ana, { booth: 'harbor', join: false }))).status, 200);
  assert.equal((await lines(withCookie('/api/lines', ana, { booth: 'aster' }))).status, 200);
  assert.deepEqual((await get(hall, ana)).booths.map((b: { place: number }) => b.place), [1, 1, 0, 1]);
});

test('recruiter routes need the recruiter cookie', async () => {
  const ana = await candidate('Ana', 'lumen');
  for (const route of [next, recruiterToken, end, notes]) assert.equal((await route(withCookie('/x', ana, {}))).status, 403);
  assert.equal((await consoleRoute(withCookie('/x', ana, undefined, 'GET'))).status, 403);
  assert.equal((await signIn(request('/x', null, { passcode: 'nope', name: 'X', booth: 'lumen' }))).status, 403);
  assert.equal((await talkToken(request('/x', null))).status, 401);
  assert.equal((await lines(request('/x', null, { booth: 'lumen' }))).status, 401);
  const forged = `job-fair-booths=${Buffer.from(JSON.stringify({ role: 'recruiter', id: 'x', name: 'X', booth: 'lumen', exp: 9e9 })).toString('base64url')}.x`;
  assert.equal((await next(withCookie('/x', forged))).status, 403);
});

const SECRET = 'whsec_' + 'test'.repeat(8);
const S0 = 1_900_000_000;
function delivery(room: string, identity: string, id: string, secret = SECRET) {
  const body = JSON.stringify({ id, type: 'participant.left', created: S0, region: 'global', project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE', apiVersion: '2026-11-15', data: { room: { name: room, sid: 'rm_1' }, participant: { sid: 'pa_1', identity }, reason: 'left' } });
  return { body, headers: new Headers({ 'Purpleume-Signature': signWebhook(body, secret, S0), 'Purpleume-Event-Id': id }) };
}

test('the webhook ends the talk when the candidate leaves, once; a bad signature is refused', async () => {
  const ana = await candidate('Ana', 'lumen');
  const kim = await recruiter('Kim', 'lumen');
  await next(withCookie('/x', kim));
  const claims = decodeToken((await (await talkToken(withCookie('/x', ana))).json()).token).claims;
  const now = new Date((S0 + 5) * 1000);
  const bad = delivery(claims.room, claims.sub, 'evt_00000000000000000000000001', 'whsec_' + 'nope'.repeat(8));
  assert.equal((await handleWebhook(bad.body, bad.headers, SECRET, now)).status, 400);
  const recruiterLeft = delivery(claims.room, 'recruiter-x', 'evt_00000000000000000000000002');
  assert.equal((await handleWebhook(recruiterLeft.body, recruiterLeft.headers, SECRET, now)).note, 'ignored');
  const left = delivery(claims.room, claims.sub, 'evt_00000000000000000000000003');
  assert.equal((await handleWebhook(left.body, left.headers, SECRET, now)).note, 'talk ended');
  assert.equal((await handleWebhook(left.body, left.headers, SECRET, now)).note, 'duplicate');
  assert.deepEqual(closed, [claims.room]);
});

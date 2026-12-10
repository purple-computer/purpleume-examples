import assert from 'node:assert/strict';
import { test } from 'node:test';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.GUIDE_PASSCODE = 'guide passcode for tests';

const { app } = await import('../lib/app.ts');
const { setRest } = await import('../lib/purpleume.ts');
const { seal } = await import('../lib/seal.ts');

const closed: string[] = [];
setRest({ rooms: { close: async (room: string) => void closed.push(room) } } as never);

function call(path: string, body?: unknown, session?: string): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session) headers.authorization = `Bearer ${session}`;
  return app(new Request(`https://tours.example${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}
const claims = (token: string): Record<string, any> => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

async function guide(): Promise<string> {
  return (await (await call('/api/guide/sign-in', { name: 'Rita', passcode: 'guide passcode for tests' })).json()).session;
}
async function newTour(g: string): Promise<string> {
  return (await (await call('/api/tours', { title: 'Lisbon morning market' }, g)).json()).tour;
}

test('GET /healthz answers 200', async () => {
  assert.equal((await app(new Request('https://tours.example/healthz'))).status, 200);
});

test("only a guide makes tours and tickets; the guide's token sends camera and microphone", async () => {
  assert.equal((await call('/api/guide/sign-in', { name: 'Rita', passcode: 'not the passcode' })).status, 403);
  assert.equal((await call('/api/tours', { title: 'x' })).status, 401);
  const g = await guide();
  const tour = await newTour(g);
  assert.equal((await call('/api/tickets', { tour })).status, 401);
  const t = claims((await (await call('/api/token', { tour }, g)).json()).token);
  assert.match(t.room, /^live-[0-9a-f]{12}$/);
  assert.deepEqual(t.grants.sources, ['camera', 'microphone']);
  assert.equal(t.grants.publish, true);
  assert.equal(t.grants.message, true);
  assert.equal(t.maxResolution, '720p');
});

test('a viewer with a ticket watches and sends messages, publishing nothing', async () => {
  const g = await guide();
  const tour = await newTour(g);
  const guideRoom = claims((await (await call('/api/token', { tour }, g)).json()).token).room;
  const { ticket, link } = await (await call('/api/tickets', { tour }, g)).json();
  assert.equal(link, `livetour://ticket#${ticket}`);
  const redeemed = await (await call('/api/tickets/redeem', { ticket, name: 'Viv' })).json();
  assert.equal(redeemed.title, 'Lisbon morning market');
  const v = claims((await (await call('/api/token', {}, redeemed.session)).json()).token);
  assert.equal(v.room, guideRoom);
  assert.match(v.sub, /^viewer-[0-9a-f]{12}$/);
  assert.equal(v.grants.publish, false);
  assert.equal(v.grants.message, true);
  assert.equal(v.metadata, '{"role":"viewer"}');
  assert.equal(v.maxResolution, '720p');
});

test('one identity per ticket: the same ticket twice is the same participant', async () => {
  const g = await guide();
  const { ticket } = await (await call('/api/tickets', { tour: await newTour(g) }, g)).json();
  const a = await (await call('/api/tickets/redeem', { ticket, name: 'Viv' })).json();
  const b = await (await call('/api/tickets/redeem', { ticket, name: 'Someone else' })).json();
  const sub = async (s: string) => claims((await (await call('/api/token', {}, s)).json()).token).sub;
  assert.equal(await sub(a.session), await sub(b.session));
});

test('no ticket, a changed one, an expired one, or a tour id as a ticket: 403', async () => {
  const g = await guide();
  const tour = await newTour(g);
  const { ticket } = await (await call('/api/tickets', { tour }, g)).json();
  assert.equal((await call('/api/tickets/redeem', { name: 'Viv' })).status, 403);
  assert.equal((await call('/api/tickets/redeem', { ticket: ticket.replace(/.$/, (c: string) => (c === 'A' ? 'B' : 'A')), name: 'Viv' })).status, 403);
  const old = seal('ticket', { room: 'live-000000000000', title: 'x', no: '0' }, 60, Date.now() - 120_000);
  assert.equal((await call('/api/tickets/redeem', { ticket: old, name: 'Viv' })).status, 403);
  assert.equal((await call('/api/tickets/redeem', { ticket: tour, name: 'Viv' })).status, 403);
  assert.equal((await call('/api/token', {})).status, 403);
});

test('a viewer cannot make tickets or end the tour; the guide ends it', async () => {
  const g = await guide();
  const tour = await newTour(g);
  const { ticket } = await (await call('/api/tickets', { tour }, g)).json();
  const { session } = await (await call('/api/tickets/redeem', { ticket, name: 'Viv' })).json();
  assert.equal((await call('/api/tickets', { tour }, session)).status, 401);
  assert.equal((await call('/api/tours/end', { tour }, session)).status, 401);
  const room = claims((await (await call('/api/token', { tour }, g)).json()).token).room;
  assert.equal((await call('/api/tours/end', { tour }, g)).status, 200);
  assert.equal(closed.at(-1), room);
});

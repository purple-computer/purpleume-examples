import assert from 'node:assert/strict';
import { test } from 'node:test';
import Stripe from 'stripe';

// Made-up secrets of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.CONSULTANT_PASSCODE = 'consultant passcode for tests';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_' + 'test'.repeat(8);

const { app, setCloseRoom, setStore } = await import('../lib/app.ts');
const { MemoryStore } = await import('../lib/memory-store.ts');
const { seal } = await import('../lib/session.ts');
const { HOLD_MS } = await import('../lib/rules.ts');

const closed: string[] = [];
setCloseRoom(async (room) => void closed.push(room));

function call(method: string, path: string, session?: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
  const h: Record<string, string> = { 'content-type': 'application/json', ...headers };
  if (session) h.authorization = `Bearer ${session}`;
  return app(new Request(`http://localhost${path}`, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }));
}
const claims = (token: string): Record<string, any> => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

const CLIENT = 'c-00000000-0000-4000-8000-000000000001';

/** A store with one slot starting in `startsIn` ms, held by CLIENT's booking. */
async function withBooking(startsIn: number) {
  const store = new MemoryStore();
  setStore(store);
  const now = Date.now();
  const start = now + startsIn;
  await store.addSlot({ id: 's1', start, end: start + 1800_000, price: 3000, bookingId: null });
  await store.hold(
    { id: '11111111-1111-4111-8111-111111111111', slotId: 's1', start, end: start + 1800_000, price: 3000, status: 'pending', clientId: CLIENT, clientName: 'Ada', holdUntil: now + HOLD_MS, checkoutSessionId: null, checkoutUrl: null, room: 'consultation-test', closed: false },
    now,
  );
  await store.setCheckout('11111111-1111-4111-8111-111111111111', 'cs_test_1', 'https://checkout.stripe.com/x');
  return store;
}

function paidEvent() {
  const body = JSON.stringify({
    id: `evt_${Math.random()}`,
    object: 'event',
    type: 'checkout.session.completed',
    data: { object: { object: 'checkout.session', id: 'cs_test_1', payment_status: 'paid', metadata: { bookingId: '11111111-1111-4111-8111-111111111111' } } },
  });
  return { body, signature: Stripe.webhooks.generateTestHeaderString({ payload: body, secret: process.env.STRIPE_WEBHOOK_SECRET! }) };
}

test('GET /healthz answers 200, and /return only links back to the app', async () => {
  assert.equal((await call('GET', '/healthz')).status, 200);
  const page = await (await call('GET', '/return?booking=11111111-1111-4111-8111-111111111111')).text();
  assert.match(page, /paidconsultation:\/\/booking\/11111111-1111-4111-8111-111111111111/);
  assert.doesNotMatch(await (await call('GET', '/return?booking=<script>')).text(), /<script>/);
});

test('the consultant signs in with the passcode and publishes a slot', async () => {
  setStore(new MemoryStore());
  assert.equal((await call('POST', '/api/consultant/sign-in', undefined, { passcode: 'nope' })).status, 401);
  const { session } = await (await call('POST', '/api/consultant/sign-in', undefined, { passcode: 'consultant passcode for tests' })).json();
  assert.equal((await call('GET', '/api/consultant/slots')).status, 401);
  const start = new Date(Date.now() + 3600_000).toISOString();
  assert.equal((await call('POST', '/api/consultant/slots', session, { start, minutes: 30, price: 3000 })).status, 201);
  assert.equal((await call('POST', '/api/consultant/slots', session, { start, minutes: 30, price: 3000 })).status, 409);
  const slots = (await (await call('GET', '/api/slots')).json()).slots;
  assert.equal(slots.length, 1);
  assert.equal(slots[0].price, 3000);
});

test('a client sees only their own booking; no token until the webhook says paid', async () => {
  await withBooking(60_000);
  const mine = seal({ role: 'client', id: CLIENT });
  const other = seal({ role: 'client', id: 'c-00000000-0000-4000-8000-000000000002' });
  const path = '/api/bookings/11111111-1111-4111-8111-111111111111';
  assert.equal((await call('GET', path, other)).status, 404);
  assert.equal((await call('GET', path)).status, 404);
  const view = await (await call('GET', path, mine)).json();
  assert.equal(view.status, 'pending');
  assert.equal(view.checkoutUrl, 'https://checkout.stripe.com/x');

  assert.equal((await call('POST', `${path}/token`, mine)).status, 403);

  // The deep link back to the app changes nothing; the signed webhook does.
  const { body, signature } = paidEvent();
  assert.equal((await call('POST', '/api/webhooks/stripe', undefined, body, { 'stripe-signature': 'v1=forged' })).status, 400);
  assert.equal((await call('POST', '/api/webhooks/stripe', undefined, body, { 'stripe-signature': signature })).status, 200);
  assert.equal((await (await call('GET', path, mine)).json()).status, 'paid');

  const res = await call('POST', `${path}/token`, mine);
  assert.equal(res.status, 200);
  const c = claims((await res.json()).token);
  assert.equal(c.room, 'consultation-test');
  assert.equal(c.sub, 'client');
  assert.equal(c.name, 'Ada');
  assert.ok(c.exp - c.iat <= 600);

  const consultant = seal({ role: 'consultant' });
  assert.equal(claims((await (await call('POST', `${path}/token`, consultant)).json()).token).sub, 'consultant');
  assert.equal((await call('POST', `${path}/token`, other)).status, 404);
});

test('too early for a token, and the room is closed after the end', async () => {
  const store = await withBooking(2 * 3600_000);
  const { body, signature } = paidEvent();
  await call('POST', '/api/webhooks/stripe', undefined, body, { 'stripe-signature': signature });
  const mine = seal({ role: 'client', id: CLIENT });
  const res = await call('POST', '/api/bookings/11111111-1111-4111-8111-111111111111/token', mine);
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, 'too_early');

  closed.length = 0;
  const later = Date.now() + 3 * 3600_000;
  assert.deepEqual((await store.dueToClose(later)).map((b) => b.room), ['consultation-test']);
  const realNow = Date.now;
  Date.now = () => later;
  try {
    assert.deepEqual(await (await call('GET', '/api/cron/close-rooms')).json(), { closed: 1 });
  } finally {
    Date.now = realNow;
  }
  assert.deepEqual(closed, ['consultation-test']);
});

test('a booking without a name is refused before anything is held', async () => {
  setStore(new MemoryStore());
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  assert.equal((await call('POST', '/api/bookings', undefined, { slotId: 's1', name: ' ' })).status, 400);
  assert.equal((await call('POST', '/api/bookings', undefined, { slotId: 'nope', name: 'Ada' })).status, 404);
});

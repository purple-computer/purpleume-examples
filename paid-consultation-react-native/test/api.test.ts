import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ConsultServer, ServerError } from '../src/api.ts';

const ID = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
type Sent = { url: string; method: string; credentials: string; body?: string };

function fake(answers: Array<{ status: number; body: unknown }>) {
  const sent: Sent[] = [];
  const server = new ConsultServer('http://127.0.0.1:3000', async (url, init) => {
    sent.push({ url, method: init.method, credentials: init.credentials, body: init.body });
    const a = answers.shift() ?? { status: 500, body: {} };
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body };
  });
  return { server, sent };
}

test('the app sends a slot and a name, and asks as the client; every request carries the cookie', async () => {
  const slot = { id: 's1', start: 1, end: 2, price: 5000, currency: 'usd' };
  const { server, sent } = fake([
    { status: 200, body: { slots: [slot] } },
    { status: 201, body: { bookingId: ID, checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test' } },
    { status: 200, body: { id: ID, status: 'paid', start: 1, end: 2, joinFrom: 0, clientName: 'Ana', checkoutUrl: null, now: 1 } },
    { status: 200, body: { token: 'jwt' } },
  ]);
  assert.deepEqual(await server.slots(), [slot]);
  assert.deepEqual(await server.book('s1', 'Ana'), { bookingId: ID, checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test' });
  assert.equal((await server.booking(ID)).status, 'paid');
  assert.equal(await server.token(ID), 'jwt');
  assert.deepEqual(
    sent.map((s) => [s.method, s.url.replace('http://127.0.0.1:3000', ''), s.credentials, s.body]),
    [
      ['GET', '/api/slots', 'include', undefined],
      ['POST', '/api/bookings', 'include', '{"slotId":"s1","name":"Ana"}'],
      ['GET', `/api/bookings/${ID}?as=client`, 'include', undefined],
      ['POST', `/api/bookings/${ID}/token?as=client`, 'include', undefined],
    ],
  );
});

test('a refused token carries the reason', async () => {
  await assert.rejects(fake([{ status: 403, body: { error: 'too_early' } }]).server.token(ID), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.message, 'too_early');
    assert.equal(err.status, 403);
    return true;
  });
  await assert.rejects(fake([{ status: 409, body: { error: 'Someone else has just booked this slot.' } }]).server.book('s1', 'Ana'), /Someone else/);
});

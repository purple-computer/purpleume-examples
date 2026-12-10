import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ReadingsServer, ServerError } from '../src/api.ts';

const ID = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
type Sent = { url: string; method: string; credentials: string; body?: string };

function fake(answers: Array<{ status: number; body: unknown }>) {
  const sent: Sent[] = [];
  const server = new ReadingsServer('http://127.0.0.1:3000', async (url, init) => {
    sent.push({ url, method: init.method, credentials: init.credentials, body: init.body });
    const a = answers.shift() ?? { status: 500, body: {} };
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body };
  });
  return { server, sent };
}

test('the app sends a name and minutes and asks as the client; every request carries the cookie', async () => {
  const { server, sent } = fake([
    { status: 200, body: { readerAvailable: true, pricePerMinute: 150, currency: 'usd', choices: [10, 20, 30] } },
    { status: 201, body: { readingId: ID, checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test' } },
    { status: 200, body: { id: ID, status: 'authorized', ended: false } },
    { status: 200, body: { token: 'jwt' } },
    { status: 200, body: { ended: true } },
  ]);
  assert.equal((await server.status()).readerAvailable, true);
  assert.equal((await server.start('Ana', 10)).readingId, ID);
  assert.equal((await server.reading(ID)).status, 'authorized');
  assert.equal(await server.token(ID), 'jwt');
  await server.end(ID);
  assert.deepEqual(
    sent.map((s) => [s.method, s.url.replace('http://127.0.0.1:3000', ''), s.credentials, s.body]),
    [
      ['GET', '/api/status', 'include', undefined],
      ['POST', '/api/readings', 'include', '{"name":"Ana","minutes":10}'],
      ['GET', `/api/readings/${ID}?as=client`, 'include', undefined],
      ['POST', `/api/readings/${ID}/token?as=client`, 'include', undefined],
      ['POST', `/api/readings/${ID}/end?as=client`, 'include', undefined],
    ],
  );
});

test('errors say what the server said', async () => {
  await assert.rejects(fake([{ status: 409, body: { error: 'The reader is not available right now.' } }]).server.start('Ana', 10), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 409);
    assert.match(err.message, /not available/);
    return true;
  });
  await assert.rejects(fake([{ status: 403, body: { error: 'not_authorized' } }]).server.token(ID), /not_authorized/);
});

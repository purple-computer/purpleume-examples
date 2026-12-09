import { after, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken, signWebhook } from '@purpleume/server';

import { fakeStripe } from './fake-stripe.mjs';

// Made-up secrets of the right shape. Tokens are signed locally and Stripe is
// the local fake, so nothing leaves this machine.
const stripe = await fakeStripe();
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.PURPLEUME_WEBHOOK_SECRET = 'whsec_test_secret_for_the_tests';
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.STRIPE_API_BASE = stripe.url;
process.env.ACCOUNTS = 'acme=cus_active,trial=cus_trial,globex=cus_none';
process.env.MEMBER_PASSCODE = 'correct horse battery';

const { POST: token, parse } = await import('../api/token.js');
const { POST: webhook } = await import('../api/webhook.js');
const { accountOf, meterEventFor, quantity, roomFor } = await import('../lib/billing.js');
const { catchUp } = await import('../scripts/catch-up.mjs');
const { setup } = await import('../scripts/setup-stripe.mjs');
const { stripe: stripeClient } = await import('../lib/config.js');

after(() => stripe.close());
beforeEach(() => {
  stripe.requests.length = 0;
  stripe.state.fail = null;
});

let ip = 0;
function tokenRequest(body, passcode = 'correct horse battery') {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++ip}`, ...(passcode ? { authorization: `Bearer ${passcode}` } : {}) },
    body: JSON.stringify(body),
  });
}

let ev = 0;
const left = (room = 'acme:standup', durationSeconds = 125, id = `evt_test${++ev}`) => ({
  id,
  type: 'participant.left',
  created: 1796800000,
  region: 'global',
  data: { room: { name: room, sid: 'rm_1' }, participant: { sid: 'pa_1', identity: 'member-1' }, reason: 'left', durationSeconds },
});
function delivery(event, secret = process.env.PURPLEUME_WEBHOOK_SECRET) {
  const raw = JSON.stringify(event);
  return new Request('http://localhost/api/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Purpleume-Signature': signWebhook(raw, secret, new Date()), 'Purpleume-Event-Id': event.id },
    body: raw,
  });
}
const meterCalls = () => stripe.requests.filter((r) => r.path === '/v1/billing/meter_events');

describe('rooms belong to accounts', () => {
  test('room names and their account', () => {
    assert.equal(roomFor('acme', 'standup'), 'acme:standup');
    assert.equal(accountOf('acme:standup'), 'acme');
    for (const r of ['standup', ':standup', 'acme:', 'ACME:x1', 'acme:standup:x', 42, undefined]) assert.equal(accountOf(r), null, String(r));
  });

  test('seconds as they are, or each stay rounded up to minutes', () => {
    assert.equal(quantity(125.4, 'seconds'), 125);
    assert.equal(quantity(125, 'minutes'), 3);
    assert.equal(quantity(60, 'minutes'), 1);
    assert.equal(quantity(-3, 'seconds'), 0);
    assert.equal(quantity(undefined, 'minutes'), 0);
  });

  test('which events become meter events', () => {
    const opts = { customers: new Map([['acme', 'cus_active']]), eventName: 'video_call_seconds', unit: 'seconds' };
    const r = meterEventFor(left('acme:standup', 90, 'evt_x'), opts);
    assert.deepEqual(r.meterEvent, { event_name: 'video_call_seconds', identifier: 'evt_x', timestamp: 1796800000, payload: { stripe_customer_id: 'cus_active', value: '90' } });
    assert.ok(meterEventFor({ ...left(), type: 'participant.joined' }, opts).skip);
    assert.ok(meterEventFor(left('lobby'), opts).skip);
    assert.ok(meterEventFor(left('other:standup'), opts).skip);
    assert.ok(meterEventFor(left('acme:standup', 0), opts).skip);
  });
});

describe('POST /api/token', () => {
  test('needs the member passcode, before anything is asked of Stripe', async () => {
    assert.equal((await token(tokenRequest({ account: 'acme', call: 'standup', name: 'Ana' }, null))).status, 401);
    assert.equal((await token(tokenRequest({ account: 'acme', call: 'standup', name: 'Ana' }, 'wrong passcode!!'))).status, 401);
    assert.equal(stripe.requests.length, 0);
  });

  test('checks the input and the account', async () => {
    assert.ok(parse({ account: 'Acme', call: 'x1', name: 'a' }).error);
    assert.ok(parse({ account: 'acme', call: '-x', name: 'a' }).error);
    assert.ok(parse({ account: 'acme', call: 'standup', name: '' }).error);
    assert.equal((await token(tokenRequest({ account: 'nobody', call: 'standup', name: 'Ana' }))).status, 404);
  });

  test('refuses an account without an active subscription', async () => {
    const res = await token(tokenRequest({ account: 'globex', call: 'standup', name: 'Ana' }));
    assert.equal(res.status, 402);
    assert.deepEqual(stripe.requests.map((r) => [r.method, r.path, r.query.customer]), [['GET', '/v1/subscriptions', 'cus_none']]);
  });

  test('mints a token for the account room, and a seat keeps the identity', async () => {
    const res = await token(tokenRequest({ account: 'acme', call: 'Standup', name: 'Ana' }));
    assert.equal(res.status, 200);
    const body = await res.json();
    const { claims } = decodeToken(body.token);
    assert.equal(claims.room, 'acme:standup');
    assert.equal(claims.sub, body.identity);
    assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
    assert.equal(claims.exp - claims.iat, 600);
    const again = await (await token(tokenRequest({ account: 'acme', call: 'standup', name: 'Ana', seat: body.seat }))).json();
    assert.equal(decodeToken(again.token).claims.sub, body.identity);
    assert.equal((await token(tokenRequest({ account: 'acme', call: 'other', name: 'Ana', seat: body.seat }))).status, 400);
    // The subscription was asked once and then cached.
    assert.equal(stripe.requests.filter((r) => r.query.customer === 'cus_active').length, 1);
  });

  test('a trialing subscription counts as active', async () => {
    assert.equal((await token(tokenRequest({ account: 'trial', call: 'standup', name: 'Ana' }))).status, 200);
  });
});

describe('POST /api/webhook', () => {
  test('refuses a delivery with a bad signature', async () => {
    assert.equal((await webhook(delivery(left(), 'whsec_someone_else'))).status, 400);
    assert.equal(meterCalls().length, 0);
  });

  test('participant.left becomes one meter event, with the event id as identifier', async () => {
    const e = left('acme:standup', 125);
    const res = await webhook(delivery(e));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { id: e.id, status: 'sent', account: 'acme', value: 125 });
    const [call] = meterCalls();
    assert.equal(call.auth, 'Bearer sk_test_fake');
    assert.deepEqual(call.form, {
      event_name: 'video_call_seconds',
      identifier: e.id,
      timestamp: '1796800000',
      'payload[stripe_customer_id]': 'cus_active',
      'payload[value]': '125',
    });
    // The same delivery again: nothing more goes to Stripe.
    assert.equal((await (await webhook(delivery(e))).json()).status, 'duplicate');
    assert.equal(meterCalls().length, 1);
  });

  test('other events and rooms of nobody are acknowledged without billing', async () => {
    const joined = { ...left(), type: 'participant.joined' };
    assert.equal((await (await webhook(delivery(joined))).json()).status, 'ignored');
    assert.equal((await (await webhook(delivery(left('lobby')))).json()).status, 'skipped');
    assert.equal(meterCalls().length, 0);
  });

  test('a refusal by Stripe is answered 200, so purpleUMe does not retry it', async () => {
    stripe.state.fail = 400;
    const res = await webhook(delivery(left()));
    assert.equal(res.status, 200);
    assert.equal((await res.json()).status, 'refused');
  });

  test('Stripe unreachable: 500, and the retry is reported', async () => {
    stripe.state.fail = 500;
    const e = left();
    assert.equal((await webhook(delivery(e))).status, 500);
    stripe.state.fail = null;
    assert.equal((await (await webhook(delivery(e))).json()).status, 'sent');
  });
});

describe('scripts', () => {
  test('catch-up reports every participant.left since the time it is given', async () => {
    const asked = [];
    const client = {
      events: {
        async *listAll(params) {
          asked.push(params);
          yield left('acme:standup', 30);
          yield left('lobby', 30);
        },
      },
    };
    const counts = await catchUp('2026-12-09T00:00:00Z', undefined, client);
    assert.deepEqual(asked, [{ type: 'participant.left', since: '2026-12-09T00:00:00Z' }]);
    assert.deepEqual(counts, { sent: 1, skipped: 1, refused: 0 });
    assert.equal(meterCalls().length, 1);
  });

  test('catch-up over events the webhook already reported bills nothing twice', async () => {
    const e = left('acme:standup', 42);
    await webhook(delivery(e));
    const client = { events: { async *listAll() { yield e; } } };
    assert.deepEqual(await catchUp('2026-12-09T00:00:00Z', undefined, client), { sent: 0, skipped: 0, refused: 1 });
  });

  test('setup creates the meter, a per-second price on it and a test subscription', async () => {
    const r = await setup({ centsPerMinute: 1.2, currency: 'usd', client: stripeClient(), eventName: 'video_call_seconds', unit: 'seconds' });
    const by = (p) => stripe.requests.find((q) => q.path === p).form;
    assert.deepEqual(by('/v1/billing/meters'), {
      display_name: 'Video call time',
      event_name: 'video_call_seconds',
      'default_aggregation[formula]': 'sum',
      'customer_mapping[type]': 'by_id',
      'customer_mapping[event_payload_key]': 'stripe_customer_id',
      'value_settings[event_payload_key]': 'value',
    });
    const price = by('/v1/prices');
    assert.equal(price.unit_amount_decimal, '0.02');
    assert.equal(price['recurring[usage_type]'], 'metered');
    assert.equal(price['recurring[meter]'], r.meter);
    assert.equal(by('/v1/subscriptions')['items[0][price]'], r.price);
    assert.match(r.customer, /^cus_/);
  });
});

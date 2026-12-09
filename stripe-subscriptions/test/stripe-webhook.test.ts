import './helpers';

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import Stripe from 'stripe';

import { MemoryKv } from '../lib/kv';
import { getMember, memberByEmail, type Member } from '../lib/members';
import { handleStripeWebhook } from '../lib/stripe';

// A made-up signing secret: the payloads are signed here with Stripe's own
// test helper, the way Stripe signs real deliveries.
const SECRET = 'whsec_' + 'test'.repeat(8);
process.env.STRIPE_PRICE_MEMBER = 'price_member';
process.env.STRIPE_PRICE_SPEAKER = 'price_speaker';

function signed(event: object, secret = SECRET) {
  const body = JSON.stringify(event);
  return { body, signature: Stripe.webhooks.generateTestHeaderString({ payload: body, secret }) };
}
let n = 0;
function subscriptionEvent(type: string, memberId: string, status: string, price = 'price_member', created = 1_800_000_000 + ++n) {
  return {
    id: `evt_${++n}`,
    object: 'event',
    type,
    api_version: '2026-11-18.endive',
    created,
    data: { object: { object: 'subscription', id: 'sub_1', customer: 'cus_1', status, metadata: { memberId }, items: { data: [{ price: { id: price } }] } } },
  };
}

let kv: MemoryKv;
let member: Member;
let removed: string[];
const remove = async (m: Member) => void removed.push(m.id);
beforeEach(async () => {
  kv = new MemoryKv();
  member = await memberByEmail(kv, 'ana@example.com');
  removed = [];
});
const apply = (event: object) => {
  const { body, signature } = signed(event);
  return handleStripeWebhook(body, signature, SECRET, kv, remove);
};

test('customer.subscription.created writes the status and the plan of the price', async () => {
  assert.deepEqual(await apply(subscriptionEvent('customer.subscription.created', member.id, 'active', 'price_speaker')), { status: 200, note: 'active speaker' });
  const m = (await getMember(kv, member.id))!;
  assert.equal(m.status, 'active');
  assert.equal(m.plan, 'speaker');
  assert.equal(m.customerId, 'cus_1');
  assert.deepEqual(removed, []);
});

test('losing access removes the member from the live room; deleted is canceled', async () => {
  await apply(subscriptionEvent('customer.subscription.created', member.id, 'active'));
  assert.equal((await apply(subscriptionEvent('customer.subscription.updated', member.id, 'past_due'))).note, 'past_due member');
  assert.deepEqual(removed, [member.id]);
  await apply(subscriptionEvent('customer.subscription.updated', member.id, 'active'));
  assert.equal((await apply(subscriptionEvent('customer.subscription.deleted', member.id, 'active'))).note, 'canceled member');
  assert.equal((await getMember(kv, member.id))!.status, 'canceled');
  assert.deepEqual(removed, [member.id, member.id]);
});

test('a repeated delivery is applied once and an older event does not undo a newer one', async () => {
  const created = subscriptionEvent('customer.subscription.created', member.id, 'active', 'price_member', 1_900_000_000);
  await apply(created);
  assert.equal((await apply(created)).note, 'duplicate');
  const older = subscriptionEvent('customer.subscription.updated', member.id, 'incomplete', 'price_member', 1_800_000_000);
  assert.equal((await apply(older)).note, 'older than the last update');
  assert.equal((await getMember(kv, member.id))!.status, 'active');
});

test('a wrong signature, another secret or a changed body is refused with 400; other events are ignored', async () => {
  const { body, signature } = signed(subscriptionEvent('customer.subscription.created', member.id, 'active'));
  assert.equal((await handleStripeWebhook(body, 't=1,v1=00', SECRET, kv, remove)).status, 400);
  assert.equal((await handleStripeWebhook(body, null, SECRET, kv, remove)).status, 400);
  assert.equal((await handleStripeWebhook(body.replace('"active"', '"trialing"'), signature, SECRET, kv, remove)).status, 400);
  const other = signed(subscriptionEvent('customer.subscription.created', member.id, 'active'), 'whsec_' + 'other'.repeat(6));
  assert.equal((await handleStripeWebhook(other.body, other.signature, SECRET, kv, remove)).status, 400);
  assert.equal((await getMember(kv, member.id))!.status, undefined);
  assert.equal((await apply({ ...subscriptionEvent('x', member.id, 'active'), type: 'invoice.paid' })).note, 'ignored');
  assert.equal((await apply(subscriptionEvent('customer.subscription.created', 'member-unknown', 'active'))).note, 'no member');
});

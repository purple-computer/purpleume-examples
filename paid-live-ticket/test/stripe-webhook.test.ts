import assert from 'node:assert/strict';
import { test } from 'node:test';
import Stripe from 'stripe';

import { readEvent } from '../lib/event';
import { MemoryStore } from '../lib/memory-store';
import { newTicket } from '../lib/store';
import type { Ticket } from '../lib/store';
import { createCheckout, handleStripeWebhook } from '../lib/stripe';
import type { CheckoutApi } from '../lib/stripe';

// A made-up signing secret: the payloads are signed here with Stripe's own
// test helper, the way Stripe signs real deliveries.
const SECRET = 'whsec_' + 'test'.repeat(8);
const T0 = Date.UTC(2030, 0, 1, 9, 0);

function signed(event: object, secret = SECRET): { body: string; signature: string } {
  const body = JSON.stringify(event);
  return { body, signature: Stripe.webhooks.generateTestHeaderString({ payload: body, secret }) };
}

function event(id: string, type: string, object: Record<string, unknown>) {
  return { id, object: 'event', type, api_version: '2026-11-18.endive', created: 1, data: { object } };
}

async function setup() {
  const store = new MemoryStore(() => T0);
  const ticket = newTicket(T0);
  await store.reserve(ticket, 9, T0);
  await store.setCheckout(ticket.id, 'cs_test_1');
  const removed: Ticket[] = [];
  const remove = async (t: Ticket) => void removed.push(t);
  return { store, ticket, removed, remove };
}

const completed = (ticketId: string, payment_status = 'paid') =>
  event('evt_1', 'checkout.session.completed', { object: 'checkout.session', id: 'cs_test_1', payment_status, payment_intent: 'pi_1', metadata: { ticketId } });

test('a signed checkout.session.completed with payment_status paid makes the ticket paid', async () => {
  const { store, ticket, remove } = await setup();
  const { body, signature } = signed(completed(ticket.id));
  assert.deepEqual(await handleStripeWebhook(body, signature, SECRET, store, remove), { status: 200, note: 'paid' });
  assert.equal((await store.ticket(ticket.id))!.status, 'paid');
});

test('the same event delivered twice is applied once', async () => {
  const { store, ticket, remove } = await setup();
  const { body, signature } = signed(completed(ticket.id));
  await handleStripeWebhook(body, signature, SECRET, store, remove);
  assert.deepEqual(await handleStripeWebhook(body, signature, SECRET, store, remove), { status: 200, note: 'duplicate' });
});

test('a wrong signature, another secret or a changed body is refused with 400', async () => {
  const { store, ticket, remove } = await setup();
  const { body, signature } = signed(completed(ticket.id));
  assert.equal((await handleStripeWebhook(body, 't=1,v1=00', SECRET, store, remove)).status, 400);
  assert.equal((await handleStripeWebhook(body, null, SECRET, store, remove)).status, 400);
  const other = signed(completed(ticket.id), 'whsec_' + 'other'.repeat(6));
  assert.equal((await handleStripeWebhook(other.body, other.signature, SECRET, store, remove)).status, 400);
  assert.equal((await handleStripeWebhook(body.replace('"paid"', '"unpaid"'), signature, SECRET, store, remove)).status, 400);
  assert.equal((await store.ticket(ticket.id))!.status, 'pending');
});

test('a completed session that is not paid yet leaves the ticket pending', async () => {
  const { store, ticket, remove } = await setup();
  const { body, signature } = signed(completed(ticket.id, 'unpaid'));
  assert.deepEqual(await handleStripeWebhook(body, signature, SECRET, store, remove), { status: 200, note: 'ignored' });
  assert.equal((await store.ticket(ticket.id))!.status, 'pending');
});

test('checkout.session.expired frees the seat', async () => {
  const { store, ticket, remove } = await setup();
  const { body, signature } = signed(event('evt_2', 'checkout.session.expired', { object: 'checkout.session', id: 'cs_test_1', metadata: { ticketId: ticket.id } }));
  await handleStripeWebhook(body, signature, SECRET, store, remove);
  assert.equal((await store.ticket(ticket.id))!.status, 'expired');
});

test('a full refund marks the ticket refunded and removes its viewer; a partial one does not', async () => {
  const { store, ticket, removed, remove } = await setup();
  const paid = signed(completed(ticket.id));
  await handleStripeWebhook(paid.body, paid.signature, SECRET, store, remove);

  const partial = signed(event('evt_3', 'charge.refunded', { object: 'charge', id: 'ch_1', payment_intent: 'pi_1', refunded: false }));
  assert.equal((await handleStripeWebhook(partial.body, partial.signature, SECRET, store, remove)).note, 'ignored');
  assert.equal(removed.length, 0);

  const full = signed(event('evt_4', 'charge.refunded', { object: 'charge', id: 'ch_1', payment_intent: 'pi_1', refunded: true }));
  assert.equal((await handleStripeWebhook(full.body, full.signature, SECRET, store, remove)).note, 'refunded');
  assert.equal((await store.ticket(ticket.id))!.status, 'refunded');
  assert.deepEqual(removed.map((t) => t.identity), [ticket.identity]);
});

test('when removing the viewer fails, the event is not remembered, so the retry removes them', async () => {
  const { store, ticket, removed, remove } = await setup();
  const paid = signed(completed(ticket.id));
  await handleStripeWebhook(paid.body, paid.signature, SECRET, store, remove);
  const full = signed(event('evt_5', 'charge.refunded', { object: 'charge', id: 'ch_1', payment_intent: 'pi_1', refunded: true }));
  await assert.rejects(
    handleStripeWebhook(full.body, full.signature, SECRET, store, async () => {
      throw new Error('network');
    }),
  );
  assert.equal((await handleStripeWebhook(full.body, full.signature, SECRET, store, remove)).note, 'refunded');
  assert.equal(removed.length, 1);
});

test('the Checkout Session carries the ticket id and the price, once per ticket', async () => {
  const calls: unknown[][] = [];
  const api = {
    create: async (...args: unknown[]) => {
      calls.push(args);
      return { id: 'cs_test_9', url: 'https://checkout.stripe.com/c/pay/cs_test_9' };
    },
  } as unknown as CheckoutApi;
  const e = readEvent({ TICKET_PRICE: '1500', EVENT_TITLE: 'Night show' });
  const ticket = newTicket(T0);
  assert.deepEqual(await createCheckout(api, e, ticket, 'https://shows.example', T0), { id: 'cs_test_9', url: 'https://checkout.stripe.com/c/pay/cs_test_9' });
  const [params, options] = calls[0] as [Record<string, any>, Record<string, string>];
  assert.equal(params.metadata.ticketId, ticket.id);
  assert.equal(params.line_items[0].price_data.unit_amount, 1500);
  assert.equal(params.line_items[0].price_data.product_data.name, 'Ticket: Night show');
  assert.equal(params.success_url, `https://shows.example/ticket/${ticket.id}`);
  assert.equal(options.idempotencyKey, `checkout-${ticket.id}`);
});

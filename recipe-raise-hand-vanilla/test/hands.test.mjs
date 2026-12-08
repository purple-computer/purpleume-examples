import { test } from 'node:test';
import assert from 'node:assert/strict';

import { HandQueue, parseHand, isHost, TOPIC } from '../public/hands.js';

const ANA = 'guest-00000000-0000-0000-0000-00000000000a';
const BO = 'guest-00000000-0000-0000-0000-00000000000b';
const HOST = 'host-00000000-0000-0000-0000-0000000000ff';

/** A `message` event as the SDK delivers it. */
const msg = (identity, body, sentAt = 1_000, topic = TOPIC) => ({
  topic,
  payload: JSON.stringify(body),
  from: identity ? { sid: `pa_${identity}`, identity } : undefined,
  sentAt,
});

test('hands go up in the order the server accepted them, and down again', () => {
  const q = new HandQueue();
  assert.deepEqual(q.apply(msg(BO, { up: true }, 2_000)), { kind: 'raised', identity: BO });
  q.apply(msg(ANA, { up: true }, 1_000));
  assert.deepEqual(q.list().map((h) => h.identity), [ANA, BO]);
  // Raising twice keeps the first place.
  assert.equal(q.apply(msg(ANA, { up: true }, 3_000)), null);
  assert.equal(q.since(ANA), 1_000);
  assert.deepEqual(q.apply(msg(ANA, { up: false })), { kind: 'lowered', identity: ANA });
  assert.deepEqual(q.list().map((h) => h.identity), [BO]);
});

test('only a host, or your server, lowers somebody else', () => {
  const q = new HandQueue();
  q.apply(msg(ANA, { up: true }, 1_000));
  q.apply(msg(BO, { up: true }, 2_000));
  // A guest who sends a host command is ignored.
  assert.equal(q.apply(msg(BO, { lower: ANA })), null);
  assert.equal(q.apply(msg(BO, { lowerAll: true })), null);
  assert.equal(q.list().length, 2);

  assert.deepEqual(q.apply(msg(HOST, { lower: ANA })), { kind: 'lowered', identity: ANA });
  assert.ok(!q.has(ANA));
  // Messages from your server have no `from`.
  assert.deepEqual(q.apply(msg(undefined, { lowerAll: true })), { kind: 'cleared' });
  assert.equal(q.list().length, 0);
});

test('an answer to hello keeps its place, within reason', () => {
  const q = new HandQueue();
  q.apply(msg(BO, { up: true, since: 500 }, 5_000));
  q.apply(msg(ANA, { up: true }, 4_000));
  assert.deepEqual(q.list().map((h) => h.identity), [BO, ANA]);

  // Up to a day back is kept; a time in the future, or older, falls back to sentAt.
  const r = new HandQueue();
  r.apply(msg(ANA, { up: true, since: 99_000_000 }, 100_000_000));
  assert.equal(r.since(ANA), 99_000_000);
  const s = new HandQueue();
  s.apply(msg(ANA, { up: true, since: 1 }, 100_000_000));
  assert.equal(s.since(ANA), 100_000_000);
  const t = new HandQueue();
  t.apply(msg(ANA, { up: true, since: 200 }, 100));
  assert.equal(t.since(ANA), 100);
});

test('hello is reported so the page can answer', () => {
  const q = new HandQueue();
  assert.deepEqual(q.apply(msg(BO, { hello: true })), { kind: 'hello', identity: BO });
});

test('other topics and malformed payloads are ignored', () => {
  const q = new HandQueue();
  assert.equal(q.apply(msg(ANA, { up: true }, 1, 'chat')), null);
  assert.equal(q.apply({ topic: TOPIC, payload: 'not json', from: { sid: 'x', identity: ANA }, sentAt: 1 }), null);
  assert.equal(parseHand('null'), null);
  assert.equal(parseHand('[]'), null);
  assert.equal(parseHand('{"up":"yes"}'), null);
  assert.equal(parseHand(JSON.stringify({ lower: 'x'.repeat(200) })), null);
  assert.equal(q.list().length, 0);
});

test('hosts are the identities the token server made with the passcode', () => {
  assert.ok(isHost(HOST));
  assert.ok(!isHost(ANA));
  assert.ok(!isHost(undefined));
});

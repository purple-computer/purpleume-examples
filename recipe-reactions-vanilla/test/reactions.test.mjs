import { test } from 'node:test';
import assert from 'node:assert/strict';

import { REACTIONS, encodeReaction, parseReaction, reactionForKey, Cooldown, COOLDOWN_MS } from '../public/reactions.js';

test('six reactions, each with a key and an emoji', () => {
  assert.equal(REACTIONS.length, 6);
  assert.deepEqual(REACTIONS.map((r) => r.key), ['1', '2', '3', '4', '5', '6']);
  for (const r of REACTIONS) assert.ok(r.emoji.length > 0);
});

test('a reaction goes out as a short JSON payload and comes back as the same entry', () => {
  const payload = encodeReaction('clap');
  assert.equal(payload, '{"r":"clap"}');
  assert.equal(parseReaction(payload).code, 'clap');
  assert.throws(() => encodeReaction('<img>'));
});

test('anything that is not one of ours is dropped', () => {
  assert.equal(parseReaction('{"r":"<img src=x onerror=alert(1)>"}'), null);
  assert.equal(parseReaction('{"r":"toString"}'), null);
  assert.equal(parseReaction('{"r":"__proto__"}'), null);
  assert.equal(parseReaction('clap'), null);
  assert.equal(parseReaction('null'), null);
  assert.equal(parseReaction(`{"r":"clap","pad":"${'x'.repeat(100)}"}`), null);
  assert.equal(parseReaction(undefined), null);
});

test('keys 1 to 6 pick a reaction', () => {
  assert.equal(reactionForKey('1').code, 'thumbs');
  assert.equal(reactionForKey('6').code, 'party');
  assert.equal(reactionForKey('7'), null);
});

test('one reaction per sender per cooldown, counted per sender', () => {
  const c = new Cooldown();
  assert.ok(c.allow('ana', 1_000));
  assert.ok(!c.allow('ana', 1_000 + COOLDOWN_MS - 1));
  assert.ok(c.allow('bo', 1_000), 'another sender is not held back');
  assert.ok(c.allow('ana', 1_000 + COOLDOWN_MS));
  c.forget('ana');
  assert.ok(c.allow('ana', 1_000 + COOLDOWN_MS + 1));
});

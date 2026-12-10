import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deviceText, leftLine, memberOf, Roster, sameMember, type Member } from '../src/roster.ts';

type Pub = { muted: boolean } | undefined;
const participant = (identity: string, opts: { name?: string; local?: boolean; mic?: Pub; camera?: Pub } = {}) => ({
  identity,
  name: opts.name,
  isLocal: opts.local ?? false,
  connectionQuality: 'good' as const,
  getPublication: (source: string) => (source === 'microphone' ? opts.mic : source === 'camera' ? opts.camera : undefined),
});

const m = (identity: string, extra: Partial<Member> = {}): Member => ({
  identity,
  name: identity,
  isYou: false,
  mic: 'on',
  camera: 'on',
  quality: 'good',
  ...extra,
});

test('a row reads off, muted or on from the publications', () => {
  const row = memberOf(participant('guest-1', { name: 'Ada', mic: { muted: true }, camera: undefined }));
  assert.deepEqual(row, { identity: 'guest-1', name: 'Ada', isYou: false, mic: 'muted', camera: 'off', quality: 'good' });
  assert.equal(memberOf(participant('guest-2', { mic: { muted: false } })).mic, 'on');
});

test('without a name the row shows the identity', () => {
  assert.equal(memberOf(participant('guest-3')).name, 'guest-3');
});

test('you first, then everyone in the order they came, even after a re-sync', () => {
  const r = new Roster();
  r.sync([m('b'), m('a')]);
  r.sync([m('c'), m('me', { isYou: true }), m('a'), m('b')]);
  assert.deepEqual(r.members.map((x) => x.identity), ['me', 'b', 'a', 'c']);
});

test('an unchanged row keeps its object, a changed one is new', () => {
  const r = new Roster();
  r.sync([m('a'), m('b')]);
  const [a, b] = r.members;
  r.sync([m('a'), m('b', { mic: 'muted' })]);
  assert.equal(r.members[0], a);
  assert.notEqual(r.members[1], b);
  assert.equal(r.members[1].mic, 'muted');
});

test('sync returns who is gone, and a returning person goes to the end', () => {
  const r = new Roster();
  r.sync([m('a'), m('b'), m('c')]);
  const gone = r.sync([m('a'), m('c')]);
  assert.deepEqual(gone.map((x) => x.identity), ['b']);
  r.sync([m('a'), m('c'), m('b')]);
  assert.deepEqual(r.members.map((x) => x.identity), ['a', 'c', 'b']);
});

test('sameMember compares every field', () => {
  assert.equal(sameMember(m('a'), m('a')), true);
  assert.equal(sameMember(m('a'), m('a', { quality: 'poor' })), false);
  assert.equal(sameMember(m('a'), m('a', { camera: 'off' })), false);
});

test('a line per reason, and a default for reasons a newer server adds', () => {
  assert.equal(leftLine('Ada', 'left'), 'Ada left');
  assert.equal(leftLine('Ada', 'kicked'), 'Ada was removed from the call');
  assert.equal(leftLine('Ada', 'banned'), 'Ada was removed and banned');
  assert.equal(leftLine('Ada', 'moderation'), 'Ada was removed by moderation');
  assert.equal(leftLine('Ada', 'timeout'), 'Ada lost their connection');
  assert.equal(leftLine('Ada', 'replaced'), 'Ada joined again from another device');
  assert.equal(leftLine('Ada', 'reconnect'), 'Ada left while you were away');
  assert.equal(leftLine('Ada', undefined), 'Ada left');
  assert.equal(leftLine('Ada', 'something_new'), 'Ada left');
});

test('the device text', () => {
  assert.equal(deviceText({ mic: 'muted', camera: 'on' }), 'mic muted · camera on');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Roster, sourceState, displayName, leftNotice, QUALITY } from '../public/roster.js';

/** A participant of the shape the SDK has. */
function person(identity, { isLocal = false, name, pubs = {} } = {}) {
  return {
    identity,
    name,
    isLocal,
    connectionQuality: 'good',
    getPublication: (source) => pubs[source],
  };
}

test('you first, then the others in the order they joined', () => {
  const r = new Roster();
  r.seed(person('me', { isLocal: true }), [person('ana'), person('bo')]);
  r.add(person('cy'));
  assert.deepEqual(r.list().map((p) => p.identity), ['me', 'ana', 'bo', 'cy']);
  assert.equal(r.size, 4);
  assert.equal(r.remove('ana').identity, 'ana');
  assert.equal(r.remove('nobody'), undefined);
  assert.deepEqual(r.list().map((p) => p.identity), ['me', 'bo', 'cy']);
  r.clear();
  assert.equal(r.size, 0);
});

test('someone added again keeps their place, with the newer object', () => {
  const r = new Roster();
  r.seed(person('me', { isLocal: true }), [person('ana'), person('bo')]);
  const newer = person('ana', { name: 'Ana' });
  r.add(newer);
  assert.deepEqual(r.list().map((p) => p.identity), ['me', 'ana', 'bo']);
  assert.equal(r.list()[1], newer);
});

test('after a reconnect, whoever is gone is dropped and newcomers are added', () => {
  const r = new Roster();
  r.seed(person('me', { isLocal: true }), [person('ana'), person('bo')]);
  const gone = r.reconcile(person('me', { isLocal: true }), [person('bo'), person('dee')]);
  assert.deepEqual(gone.map((p) => p.identity), ['ana']);
  assert.deepEqual(r.list().map((p) => p.identity), ['me', 'bo', 'dee']);
});

test('microphone and camera: on, muted or not published', () => {
  const p = person('ana', { pubs: { microphone: { muted: true }, camera: { muted: false } } });
  assert.equal(sourceState(p, 'microphone'), 'muted');
  assert.equal(sourceState(p, 'camera'), 'on');
  assert.equal(sourceState(person('bo'), 'camera'), 'off');
});

test('the name from the token, else the identity', () => {
  assert.equal(displayName(person('guest-1', { name: 'Ana' })), 'Ana');
  assert.equal(displayName(person('guest-1')), 'guest-1');
});

test('a line per leave reason, and one for reasons a newer server may add', () => {
  assert.equal(leftNotice('Ana', 'left'), 'Ana left the call');
  assert.equal(leftNotice('Ana', 'kicked'), 'Ana was removed from the call');
  assert.equal(leftNotice('Ana', 'banned'), 'Ana was removed and cannot rejoin');
  assert.equal(leftNotice('Ana', 'timeout'), 'Ana lost their connection');
  assert.equal(leftNotice('Ana', 'reconnect'), 'Ana left while you were reconnecting');
  assert.equal(leftNotice('Ana', undefined), 'Ana left');
  assert.equal(leftNotice('Ana', 'something_new'), 'Ana left');
  assert.deepEqual(Object.keys(QUALITY), ['excellent', 'good', 'poor', 'lost']);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { describe, parseIdentity, sortPeople, titleOf } from '../public/people.js';

test('the role and the user id from the identity', () => {
  assert.deepEqual(parseIdentity('host:u_3k9x2m7q4w1a'), { role: 'host', userId: 'u_3k9x2m7q4w1a' });
  assert.deepEqual(parseIdentity('viewer:u_1'), { role: 'viewer', userId: 'u_1' });
  // Not written by this server: no role.
  assert.deepEqual(parseIdentity('obs-encoder'), { role: null, userId: 'obs-encoder' });
  assert.deepEqual(parseIdentity('admin:u_1'), { role: null, userId: 'admin:u_1' });
  assert.deepEqual(parseIdentity(':u_1'), { role: null, userId: ':u_1' });
});

test('the title from the metadata, and nothing from metadata that is not ours', () => {
  assert.equal(titleOf('{"title":"Sales lead"}'), 'Sales lead');
  assert.equal(titleOf('{"title":42}'), '');
  assert.equal(titleOf('not json'), '');
  assert.equal(titleOf(undefined), '');
});

test('a participant as a tile shows it', () => {
  assert.deepEqual(describe({ identity: 'guest:u_9', name: 'Ana', metadata: '{"title":"Sales lead"}', isLocal: false }), {
    identity: 'guest:u_9', role: 'guest', badge: 'Guest', name: 'Ana', title: 'Sales lead', isLocal: false,
  });
  // No name in the token: the user id.
  assert.equal(describe({ identity: 'viewer:u_7' }).name, 'u_7');
  assert.equal(describe({ identity: 'whip-1' }).badge, '');
});

test('hosts first, then guests, viewers and the rest, by name', () => {
  const people = ['viewer:u_1|Zed', 'guest:u_2|Bo', 'x|Al', 'host:u_3|Mia', 'guest:u_4|Ana'].map((s) => {
    const [identity, name] = s.split('|');
    return describe({ identity, name });
  });
  assert.deepEqual(sortPeople(people).map((p) => p.name), ['Mia', 'Ana', 'Bo', 'Zed', 'Al']);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModerationIncident } from '@purpleume/server';

import { filterIncidents, incidentQuery, isIdentity, isRoomName, regionParam, sessionValue, settingsPatch, validSession } from '../lib/rules';

const PASS = 'correct horse battery';
const NOW = 1_900_000_000;

test('a session cookie made with the passcode is valid until it expires', () => {
  const v = sessionValue(PASS, NOW + 60);
  assert.equal(validSession(PASS, v, NOW), true);
  assert.equal(validSession(PASS, v, NOW + 60), false);
});

test('a cookie made with another passcode, edited or empty is refused', () => {
  const v = sessionValue(PASS, NOW + 60);
  assert.equal(validSession('another passcode!', v, NOW), false);
  assert.equal(validSession(PASS, v.replace(String(NOW + 60), String(NOW + 9999)), NOW), false);
  assert.equal(validSession(PASS, undefined, NOW), false);
  assert.equal(validSession(PASS, '', NOW), false);
  assert.equal(validSession(PASS, 'admin', NOW), false);
});

test('room names and identities follow what purpleUMe accepts', () => {
  assert.equal(isRoomName('reading-0f8e6a4c'), true);
  assert.equal(isRoomName('a/b'), false);
  assert.equal(isRoomName(''), false);
  assert.equal(isRoomName('x'.repeat(129)), false);
  assert.equal(isIdentity('user@example.com'), true);
  assert.equal(isIdentity('two words'), false);
  assert.equal(regionParam(null), undefined);
  assert.equal(regionParam('global'), 'global');
  assert.equal(regionParam('../x'), null);
});

test('the incident query passes on room, since, cursor and region only when valid', () => {
  assert.deepEqual(incidentQuery(new URLSearchParams('')), { limit: 50 });
  assert.deepEqual(incidentQuery(new URLSearchParams('room=standup&since=2030-01-01T09:00:00%2B09:00&cursor=abc&region=global')), {
    limit: 50,
    room: 'standup',
    since: '2030-01-01T00:00:00.000Z',
    cursor: 'abc',
    region: 'global',
  });
  assert.equal(typeof incidentQuery(new URLSearchParams('room=a b')), 'string');
  assert.equal(typeof incidentQuery(new URLSearchParams('since=yesterday')), 'string');
  assert.equal(typeof incidentQuery(new URLSearchParams(`cursor=${'x'.repeat(600)}`)), 'string');
});

test('incidents are filtered by category and action on the page', () => {
  const base = { createdAt: '', region: 'global', room: {}, participant: {}, track: {}, score: 0.9 };
  const list = [
    { ...base, id: 'a', category: 'sexual', action: 'block' },
    { ...base, id: 'b', category: 'violence', action: 'notify' },
    { ...base, id: 'c', category: 'sexual', action: 'notify' },
  ] as ModerationIncident[];
  assert.deepEqual(filterIncidents(list, {}).map((i) => i.id), ['a', 'b', 'c']);
  assert.deepEqual(filterIncidents(list, { category: 'sexual' }).map((i) => i.id), ['a', 'c']);
  assert.deepEqual(filterIncidents(list, { category: 'sexual', action: 'notify' }).map((i) => i.id), ['c']);
});

test('a settings change with valid fields becomes the PATCH as sent', () => {
  const body = {
    enabled: true,
    mode: 'auto',
    failMode: 'closed',
    actions: { sexual: 'block', violence: 'notify' },
    thresholds: { dangerous: 0.9 },
    sources: ['camera'],
    allowTokenOverride: false,
    allowRemoteProcessing: true,
    allowExternalProcessing: false,
  };
  assert.deepEqual(settingsPatch(body), body);
});

test('unknown fields, wrong values and empty changes are refused', () => {
  const bad = [
    null,
    [],
    'enabled',
    {},
    { allowDistillation: true },
    { apiSecret: 'x' },
    { enabled: 'yes' },
    { mode: 'fast' },
    { failMode: 'maybe' },
    { actions: { sexual: 'delete' } },
    { actions: { nudity: 'block' } },
    { actions: {} },
    { thresholds: { sexual: 0.3 } },
    { thresholds: { sexual: 1 } },
    { thresholds: { sexual: '0.8' } },
    { sources: ['microphone'] },
    { sources: ['camera', 'camera'] },
    { sources: 'camera' },
  ];
  for (const b of bad) assert.equal(typeof settingsPatch(b), 'string', JSON.stringify(b));
});

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { authorized, incidentQuery, regionParam, settingsPatch } from '../lib/rules.js';

test('authorized wants exactly "Bearer <passcode>"', () => {
  assert.equal(authorized('Bearer correct-horse-battery', 'correct-horse-battery'), true);
  assert.equal(authorized('Bearer correct-horse-batter', 'correct-horse-battery'), false);
  assert.equal(authorized('correct-horse-battery', 'correct-horse-battery'), false);
  assert.equal(authorized('Basic correct-horse-battery', 'correct-horse-battery'), false);
  assert.equal(authorized(undefined, 'correct-horse-battery'), false);
});

test('settingsPatch keeps known fields with valid values', () => {
  assert.deepEqual(settingsPatch({ enabled: true, mode: 'auto', failMode: 'closed', actions: { violence: 'blur' }, thresholds: { dangerous: 0.9 }, sources: ['camera'] }), {
    enabled: true, mode: 'auto', failMode: 'closed', actions: { violence: 'blur' }, thresholds: { dangerous: 0.9 }, sources: ['camera'],
  });
  assert.deepEqual(settingsPatch({ allowExternalProcessing: false }), { allowExternalProcessing: false });
});

test('settingsPatch refuses everything else', () => {
  for (const body of [
    null, [], 'x', {},
    { allowDistillation: true },
    { enabled: 'yes' },
    { mode: 'sometimes' },
    { failMode: 'half' },
    { actions: {} },
    { actions: { hate: 'block' } },
    { actions: { sexual: 'ban' } },
    { thresholds: { sexual: 0.49 } },
    { thresholds: { sexual: 1 } },
    { thresholds: { sexual: '0.9' } },
    { sources: ['microphone'] },
    { sources: ['camera', 'camera'] },
  ]) {
    assert.equal(typeof settingsPatch(body), 'string', JSON.stringify(body));
  }
});

test('incidentQuery checks the filters', () => {
  assert.deepEqual(incidentQuery({}), { limit: 50 });
  assert.deepEqual(incidentQuery({ room: 'a.b:c-d_e', since: '2026-12-01', limit: '200', region: 'global' }), {
    limit: 200, room: 'a.b:c-d_e', since: '2026-12-01T00:00:00.000Z', region: 'global',
  });
  for (const q of [{ room: 'a b' }, { since: 'yesterday' }, { limit: '0' }, { limit: '201' }, { limit: '1.5' }, { cursor: 'x'.repeat(513) }, { region: 'NOT A REGION' }]) {
    assert.equal(typeof incidentQuery(q), 'string', JSON.stringify(q));
  }
});

test('regionParam', () => {
  assert.equal(regionParam(undefined), undefined);
  assert.equal(regionParam(''), undefined);
  assert.equal(regionParam('global'), 'global');
  assert.equal(regionParam('../x'), null);
});

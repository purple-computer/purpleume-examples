import assert from 'node:assert/strict';
import { test } from 'node:test';

import { VISIT_SECONDS, Visits, cleanName, lobbyView } from '../visits.mjs';

test('a visit goes scheduled, waiting, admitted, finished; the steps keep their order', () => {
  const visits = new Visits();
  const { visit } = visits.create('Ana');
  const v = visits.get(visit.id);
  assert.equal(v.state, 'scheduled');
  assert.match(v.room, /^visit-[0-9a-f-]{36}$/);
  assert.equal(visits.admit(v), false, 'nobody is waiting yet');
  assert.equal(visits.wait(v), true);
  assert.equal(visits.stopWaiting(v), true);
  assert.equal(v.state, 'scheduled');
  visits.wait(v);
  assert.equal(visits.admit(v), true);
  assert.equal(visits.wait(v), false, 'an admitted patient does not go back to waiting');
  assert.equal(visits.finish(v), true);
  assert.equal(visits.finish(v), false);
  assert.equal(visits.admit(v), false);
});

test('the link key is not stored; opening it again replaces the earlier patient session', () => {
  const visits = new Visits();
  const { visit, key } = visits.create('Ana');
  assert.ok(!JSON.stringify(visits.list()).includes(key));
  assert.equal(visits.openLink('wrong'), null);
  const first = visits.openLink(key);
  assert.equal(visits.ofPatient(first)?.id, visit.id);
  const second = visits.openLink(key);
  assert.equal(visits.ofPatient(first), null);
  assert.equal(visits.ofPatient(second)?.id, visit.id);
  assert.equal(visits.ofPatient(''), null);
  visits.finish(visits.get(visit.id));
  assert.equal(visits.openLink(key), null, 'the link of a finished visit is dead');
});

test('visits expire after VISIT_SECONDS and are swept', () => {
  let now = 1_000_000;
  const visits = new Visits(() => now);
  const { visit } = visits.create('Ana');
  now += VISIT_SECONDS * 1000;
  assert.equal(visits.get(visit.id), null);
  assert.equal(visits.byRoom(visit.room), null);
  visits.sweep();
  assert.deepEqual(visits.list(), []);
});

test('names are cleaned; the lobby view has no link or session', () => {
  assert.equal(cleanName('  Ana\u0000 \n Silva '), 'Ana Silva');
  assert.equal(cleanName(42), '');
  assert.equal([...cleanName('x'.repeat(100))].length, 60);
  const visits = new Visits();
  const { visit, key } = visits.create('Ana');
  visits.openLink(key);
  const view = lobbyView(visits.get(visit.id));
  assert.deepEqual(Object.keys(view).sort(), ['finishedAt', 'id', 'patientLeftAt', 'patientName', 'startedAt', 'state', 'waitingSince']);
});

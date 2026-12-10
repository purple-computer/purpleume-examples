import assert from 'node:assert/strict';
import { test } from 'node:test';

import { afterDisconnect, afterPoll, stageOrder } from '../src/stage.ts';

test('the host first, then the OBS broadcast, then guests by name; viewers are left out', () => {
  const order = stageOrder([
    { identity: 'v1.stage-a', name: 'Zoe', publishing: true },
    { identity: 'viewer-2', name: 'Al', publishing: false },
    { identity: 'studio', name: 'Studio', publishing: true },
    { identity: 'v3.stage-b', name: 'Ben', publishing: true },
    { identity: 'host', name: 'Host', publishing: true },
  ]).map((p) => p.identity);
  assert.deepEqual(order, ['host', 'studio', 'v3.stage-b', 'v1.stage-a']);
});

test('while the hand is up: on stage means join again, lowered by the host means move', () => {
  assert.deepEqual(afterPoll('raised', 'stage'), { kind: 'rejoin', note: 'The host brought you on stage.' });
  assert.deepEqual(afterPoll('raised', 'audience'), { kind: 'move', place: 'audience' });
  assert.deepEqual(afterPoll('raised', 'raised'), { kind: 'stay' });
  // On stage, the removal by the host moves the app, not the poll.
  assert.deepEqual(afterPoll('stage', 'audience'), { kind: 'stay' });
});

test('removed from the stage: back to the audience; anything else stops', () => {
  assert.deepEqual(afterDisconnect('kicked', undefined, 'stage'), { kind: 'rejoin', note: 'The host sent you back to the audience.', leaveStageFirst: false });
  assert.deepEqual(afterDisconnect('kicked', 'moderation', 'stage'), {
    kind: 'rejoin',
    note: 'Your video was flagged by moderation, so you are back in the audience.',
    leaveStageFirst: true,
  });
  assert.equal(afterDisconnect('kicked', undefined, 'audience').kind, 'stop');
  assert.equal(afterDisconnect('room_closed', undefined, 'audience').kind, 'stop');
  assert.match(afterDisconnect('forbidden', 'spending_limit', 'stage').note, /spending limit/);
});

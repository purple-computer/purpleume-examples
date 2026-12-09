import assert from 'node:assert/strict';
import { test } from 'node:test';

import { nicknameOf } from '../lib/nickname';

test('the same person has the same nickname in one call, and usually another in the next', () => {
  assert.deepEqual(nicknameOf('v-1', 'voice-a'), nicknameOf('v-1', 'voice-a'));
  const names = new Set(Array.from({ length: 20 }, (_, i) => nicknameOf('v-1', `voice-${i}`).name));
  assert.ok(names.size > 10);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cleanName, MAX_NAME_LENGTH } from '../lib/names.js';

test('names are trimmed, cleaned of control characters and shortened', () => {
  assert.equal(cleanName('  Ada   Lovelace '), 'Ada Lovelace');
  assert.equal(cleanName('Ada\u0000\u202eLovelace\n'), 'AdaLovelace');
  assert.equal(cleanName('山田 花子'), '山田 花子');
  assert.equal([...cleanName('x'.repeat(100))].length, MAX_NAME_LENGTH);
  assert.equal(cleanName('   '), '');
  assert.equal(cleanName(42), '');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CLASS_SECONDS, Classes, cleanName, isClassCode, newClassCode } from '../classes.mjs';

test('a class code is six letters or digits that are hard to mix up', () => {
  for (let i = 0; i < 1000; i++) assert.equal(isClassCode(newClassCode()), true);
  for (const bad of ['', 'ABCDE', 'ABCDEFG', 'ABCDE0', 'ABCDEO', 'ABCDEI', 'abcdef', 'ABC DE', 42]) assert.equal(isClassCode(bad), false, String(bad));
});

test('names: control characters removed, spaces collapsed, 40 characters at most', () => {
  assert.equal(cleanName('  Ada \n Lovelace '), 'Ada Lovelace');
  assert.equal(cleanName('A‮B\u0000C'), 'ABC');
  assert.equal(cleanName('x'.repeat(100)).length, 40);
  assert.equal(cleanName(' ​ '), '');
  assert.equal(cleanName(null), '');
});

test('only students of the class can be allowed to speak, and only while it lasts', () => {
  const c = new Classes();
  const a = c.create();
  const b = c.create();
  const s = c.addStudent(a);
  assert.equal(c.isStudent(a, s), true);
  assert.equal(c.isStudent(b, s), false);
  assert.equal(c.isAllowed(a, s), false);
  c.setAllowed(a, s, true);
  assert.equal(c.isAllowed(a, s), true);
  assert.equal(c.isAllowed(b, s), false);
  c.setAllowed(a, s, false);
  assert.equal(c.isAllowed(a, s), false);
  c.setAllowed(a, s, true);
  c.end(a);
  assert.equal(c.isStudent(a, s), false);
  assert.equal(c.isAllowed(a, s), false);
});

test('classes and sessions expire', () => {
  let now = 0;
  const c = new Classes(() => now);
  const code = c.create();
  const id = c.startSession({ role: 'teacher', code, identity: 'teacher' });
  now += CLASS_SECONDS * 1000 - 1;
  assert.notEqual(c.get(code), null);
  assert.notEqual(c.session(id), null);
  now += 1;
  assert.equal(c.get(code), null);
  assert.equal(c.session(id), null);
  assert.equal(c.session(undefined), null);
});

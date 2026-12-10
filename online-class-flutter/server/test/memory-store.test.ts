import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MemoryStore } from '../lib/memory-store.js';
import { CLASS_SECONDS, isClassCode, newClassCode } from '../lib/store.js';

test('a class code is six letters or digits that are hard to mix up', () => {
  for (let i = 0; i < 1000; i++) assert.equal(isClassCode(newClassCode()), true);
  for (const bad of ['', 'ABCDE', 'ABCDEFG', 'ABCDE0', 'ABCDEO', 'ABCDEI', 'abcdef', 'ABC DE']) assert.equal(isClassCode(bad), false, bad);
});

test('a code is taken until its class ends', async () => {
  const s = new MemoryStore();
  assert.equal(await s.createClass('K7MQ2D', { room: 'class-1' }), true);
  assert.equal(await s.createClass('K7MQ2D', { room: 'class-2' }), false);
  assert.deepEqual(await s.getClass('K7MQ2D'), { room: 'class-1' });
  await s.endClass('K7MQ2D');
  assert.equal(await s.getClass('K7MQ2D'), null);
  assert.equal(await s.createClass('K7MQ2D', { room: 'class-3' }), true);
});

test('only students of the class can be allowed to speak, and only while it lasts', async () => {
  const s = new MemoryStore();
  await s.createClass('AAAAAA', { room: 'class-a' });
  await s.createClass('BBBBBB', { room: 'class-b' });
  await s.addStudent('AAAAAA', 's-1');
  assert.equal(await s.isStudent('AAAAAA', 's-1'), true);
  assert.equal(await s.isStudent('BBBBBB', 's-1'), false);

  assert.equal(await s.isAllowed('AAAAAA', 's-1'), false);
  await s.setAllowed('AAAAAA', 's-1', true);
  assert.equal(await s.isAllowed('AAAAAA', 's-1'), true);
  assert.equal(await s.isAllowed('BBBBBB', 's-1'), false);
  await s.setAllowed('AAAAAA', 's-1', false);
  assert.equal(await s.isAllowed('AAAAAA', 's-1'), false);

  await s.setAllowed('AAAAAA', 's-1', true);
  await s.endClass('AAAAAA');
  assert.equal(await s.isStudent('AAAAAA', 's-1'), false);
  assert.equal(await s.isAllowed('AAAAAA', 's-1'), false);
  // A new class with the same code starts with nobody allowed.
  await s.createClass('AAAAAA', { room: 'class-c' });
  assert.equal(await s.isAllowed('AAAAAA', 's-1'), false);
});

test('classes and sessions expire', async () => {
  let now = 0;
  const s = new MemoryStore(() => now);
  await s.createClass('CCCCCC', { room: 'class-c' });
  await s.setSession('x', { role: 'teacher', code: 'CCCCCC', identity: 'teacher' });
  now += CLASS_SECONDS * 1000 - 1;
  assert.notEqual(await s.getClass('CCCCCC'), null);
  assert.notEqual(await s.getSession('x'), null);
  now += 1;
  assert.equal(await s.getClass('CCCCCC'), null);
  assert.equal(await s.getSession('x'), null);
});

test('request limits count per key and window', async () => {
  let now = 0;
  const s = new MemoryStore(() => now);
  for (let i = 0; i < 3; i++) assert.equal(await s.hit('k', 3, 60), true);
  assert.equal(await s.hit('k', 3, 60), false);
  assert.equal(await s.hit('other', 3, 60), true);
  now += 60_000;
  assert.equal(await s.hit('k', 3, 60), true);
});

test('hands go up and down, only while the class lasts', async () => {
  const s = new MemoryStore();
  await s.createClass('ABCDEF', { room: 'class-1' });
  await s.setHand('ABCDEF', 's-1', true);
  await s.setHand('ABCDEF', 's-2', true);
  await s.setHand('ABCDEF', 's-1', false);
  assert.deepEqual(await s.hands('ABCDEF'), ['s-2']);
  await s.endClass('ABCDEF');
  assert.deepEqual(await s.hands('ABCDEF'), []);
});

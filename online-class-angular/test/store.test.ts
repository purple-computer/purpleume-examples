import { expect, test } from 'vitest';

import { cleanName, clientIp } from '../api/_lib.js';
import { CLASS_SECONDS, isClassCode, MemoryStore, newClassCode } from '../api/_store.js';

test('a class code is six letters or digits that are hard to mix up', () => {
  for (let i = 0; i < 1000; i++) expect(isClassCode(newClassCode())).toBe(true);
  for (const bad of ['', 'ABCDE', 'ABCDEFG', 'ABCDE0', 'ABCDEO', 'ABCDEI', 'abcdef', 'ABC DE']) expect(isClassCode(bad)).toBe(false);
});

test('a code is taken until its class ends', async () => {
  const s = new MemoryStore();
  expect(await s.createClass('K7MQ2D', { room: 'class-1' })).toBe(true);
  expect(await s.createClass('K7MQ2D', { room: 'class-2' })).toBe(false);
  expect(await s.getClass('K7MQ2D')).toEqual({ room: 'class-1' });
  await s.endClass('K7MQ2D');
  expect(await s.getClass('K7MQ2D')).toBeNull();
  expect(await s.createClass('K7MQ2D', { room: 'class-3' })).toBe(true);
});

test('only students of the class can be allowed to speak, and only while it lasts', async () => {
  const s = new MemoryStore();
  await s.createClass('AAAAAA', { room: 'class-a' });
  await s.createClass('BBBBBB', { room: 'class-b' });
  await s.addStudent('AAAAAA', 's-1');
  expect(await s.isStudent('AAAAAA', 's-1')).toBe(true);
  expect(await s.isStudent('BBBBBB', 's-1')).toBe(false);

  expect(await s.isAllowed('AAAAAA', 's-1')).toBe(false);
  await s.setAllowed('AAAAAA', 's-1', true);
  expect(await s.isAllowed('AAAAAA', 's-1')).toBe(true);
  expect(await s.isAllowed('BBBBBB', 's-1')).toBe(false);
  await s.setAllowed('AAAAAA', 's-1', false);
  expect(await s.isAllowed('AAAAAA', 's-1')).toBe(false);

  await s.setAllowed('AAAAAA', 's-1', true);
  await s.endClass('AAAAAA');
  expect(await s.isStudent('AAAAAA', 's-1')).toBe(false);
  expect(await s.isAllowed('AAAAAA', 's-1')).toBe(false);
  // A new class with the same code starts with nobody allowed.
  await s.createClass('AAAAAA', { room: 'class-c' });
  expect(await s.isAllowed('AAAAAA', 's-1')).toBe(false);
});

test('classes and sessions expire', async () => {
  let now = 0;
  const s = new MemoryStore(() => now);
  await s.createClass('CCCCCC', { room: 'class-c' });
  await s.setSession('x', { role: 'teacher', code: 'CCCCCC', identity: 'teacher' });
  now += CLASS_SECONDS * 1000 - 1;
  expect(await s.getClass('CCCCCC')).not.toBeNull();
  expect(await s.getSession('x')).not.toBeNull();
  now += 1;
  expect(await s.getClass('CCCCCC')).toBeNull();
  expect(await s.getSession('x')).toBeNull();
});

test('request limits count per key and window', async () => {
  let now = 0;
  const s = new MemoryStore(() => now);
  for (let i = 0; i < 3; i++) expect(await s.hit('k', 3, 60)).toBe(true);
  expect(await s.hit('k', 3, 60)).toBe(false);
  expect(await s.hit('other', 3, 60)).toBe(true);
  now += 60_000;
  expect(await s.hit('k', 3, 60)).toBe(true);
});

test('names are cleaned and cut to 40 characters', () => {
  expect(cleanName('  Ana\u0000​  Lee \n')).toBe('Ana Lee');
  expect(cleanName(42)).toBe('');
  expect([...cleanName('x'.repeat(60))].length).toBe(40);
});

test('the loopback address counts as no address', () => {
  const at = (ip: string) => clientIp(new Request('http://x/', { headers: { 'x-forwarded-for': ip } }));
  expect(at('127.0.0.1')).toBe('');
  expect(at('::1')).toBe('');
  expect(at('::ffff:127.0.0.1')).toBe('');
  expect(at('203.0.113.5, 10.0.0.1')).toBe('203.0.113.5');
});

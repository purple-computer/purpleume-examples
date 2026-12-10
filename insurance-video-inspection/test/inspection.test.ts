import assert from 'node:assert/strict';
import { test } from 'node:test';

import { codeFrom, connectionNote, guidanceText } from '../src/inspection.ts';

const code = `eyJyb29tIjoiY2xhaW0tMSJ9.${'A'.repeat(43)}`;

test('the code from the link, from the code itself, and pasted with line breaks', () => {
  assert.equal(codeFrom(`videoinspection://inspection#${code}`), code);
  assert.equal(codeFrom(code), code);
  assert.equal(codeFrom(`  ${code.slice(0, 10)}\n${code.slice(10)} `), code);
  assert.equal(codeFrom(`videoinspection://inspection#${encodeURIComponent(code)}`), code);
});

test('anything else is not a code', () => {
  assert.equal(codeFrom(''), undefined);
  assert.equal(codeFrom(null), undefined);
  assert.equal(codeFrom('CLM-2026-0042'), undefined);
  assert.equal(codeFrom('videoinspection://inspection'), undefined);
  assert.equal(codeFrom('https://evil.example/#x.y'), undefined);
  assert.equal(codeFrom('%E0%A4%A'), undefined);
});

test('guidance is one line of plain text', () => {
  assert.equal(guidanceText('  Move\ncloser\u0007 '), 'Move closer');
  assert.equal(guidanceText('x'.repeat(200)).length, 120);
});

test('the connection note', () => {
  assert.equal(connectionNote('good', false), undefined);
  assert.match(connectionNote('poor', false)!, /Wi-Fi/);
  assert.match(connectionNote('excellent', true)!, /Reconnecting/);
});

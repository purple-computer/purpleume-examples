import { test } from 'node:test';
import assert from 'node:assert/strict';

import { handleEvent } from '../handle-event.mjs';

// handleEvent logs; capture the lines instead of printing them.
async function logged(event) {
  const lines = [];
  const original = console.log;
  console.log = (line) => lines.push(line);
  try {
    await handleEvent(event, 'webhook');
  } finally {
    console.log = original;
  }
  return lines;
}

const envelope = (type, data) => ({ id: 'evt_1', type, created: 1794787200, region: 'global', project: 'prj_1', apiVersion: '2026-11-01', data });

test('moderation.paused for a room logs the reason and when it resumes', async () => {
  const lines = await logged(envelope('moderation.paused', {
    account: 'acc_1', reason: 'quota', room: { name: 'demo', sid: 'rm_1' }, resumesAt: '2027-01-01T00:00:00Z',
  }));
  assert.match(lines[0], /moderation\.paused demo: quota, resumes 2027-01-01T00:00:00Z$/);
});

test('moderation.paused and moderation.resumed without a room are logged for the account', async () => {
  const paused = await logged(envelope('moderation.paused', { account: 'acc_1', reason: 'review', room: null, resumesAt: null }));
  assert.match(paused[0], /moderation\.paused \(account\): review$/);
  const resumed = await logged(envelope('moderation.resumed', { account: 'acc_1', reason: 'quota', room: null }));
  assert.match(resumed[0], /moderation\.resumed \(account\): quota$/);
});

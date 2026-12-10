import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cleanRecord, handleCallStats } from '../lib/callStats.js';
import { seatFor } from '../lib/token.js';

const env = { PURPLEUME_API_SECRET: `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`, CALL_PASSCODE: 'correct horse battery' };
const seat = seatFor(env.PURPLEUME_API_SECRET, 'demo', 'user-0123456789abcdef');
const record = {
  durationS: 61.4,
  samples: 30,
  rttMs: { avg: 42.5, max: 120 },
  loss: { avg: 0.004, max: 0.05 },
  kbpsUp: { avg: 950 },
  kbpsDown: { avg: 1200 },
  path: { udp: 30 },
};

function request(body, passcode = env.CALL_PASSCODE) {
  return new Request('http://localhost/api/call-stats', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${passcode}` },
    body: JSON.stringify(body),
  });
}

test('one row per call, with the identity from the seat', async () => {
  const rows = [];
  const res = await handleCallStats(request({ room: 'demo', seat, record }), env, (row) => rows.push(row));
  assert.equal(res.status, 204);
  assert.equal(rows.length, 1);
  const { at, ...row } = rows[0];
  assert.ok(!Number.isNaN(Date.parse(at)));
  assert.deepEqual(row, {
    event: 'call_stats',
    room: 'demo',
    identity: 'user-0123456789abcdef',
    durationS: 61,
    samples: 30,
    rttMs: { avg: 42.5, max: 120 },
    loss: { avg: 0.004, max: 0.05 },
    kbpsUp: { avg: 950 },
    kbpsDown: { avg: 1200 },
    path: { udp: 30, tcp: 0, relay: 0 },
  });
});

test('a wrong passcode, a seat of another room or a forged one: nothing stored', async () => {
  const rows = [];
  const store = (row) => rows.push(row);
  assert.equal((await handleCallStats(request({ room: 'demo', seat, record }, 'not the passcode'), env, store)).status, 401);
  assert.equal((await handleCallStats(request({ room: 'other', seat, record }), env, store)).status, 403);
  assert.equal((await handleCallStats(request({ room: 'demo', seat: 'user-0123456789abcdef.forged', record }), env, store)).status, 403);
  assert.equal(rows.length, 0);
});

test('a record without duration or samples: 400', async () => {
  assert.equal((await handleCallStats(request({ room: 'demo', seat, record: { samples: 3 } }), env, () => {})).status, 400);
  assert.equal((await handleCallStats(request({ room: '../x', seat, record }), env, () => {})).status, 400);
});

test('values out of range become null; unknown fields are dropped', () => {
  const r = cleanRecord({ ...record, loss: { avg: 7, max: -1 }, rttMs: { avg: 'fast' }, name: 'Ada', path: { udp: 2, satellite: 9 } });
  assert.deepEqual(r.loss, { avg: null, max: null });
  assert.deepEqual(r.rttMs, { avg: null, max: null });
  assert.deepEqual(r.path, { udp: 2, tcp: 0, relay: 0 });
  assert.equal('name' in r, false);
});

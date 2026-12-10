import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CallSummary, formatSample, type Sample } from '../src/stats.ts';

const sample = (over: Partial<Sample>): Sample => ({
  rttMs: 40,
  packetLoss: 0,
  bitrateUp: 900_000,
  bitrateDown: 1_500_000,
  connectionType: 'udp',
  timestamp: 0,
  ...over,
});

test('the panel: units, dashes until measured, red past the thresholds', () => {
  assert.deepEqual(formatSample(sample({ rttMs: 42.4, packetLoss: 0.012 })), {
    rtt: '42 ms',
    loss: '1.2 %',
    up: '900 kbps',
    down: '1.5 Mbps',
    path: 'udp',
    warn: false,
  });
  const none = formatSample(sample({ rttMs: null, packetLoss: null, connectionType: null }));
  assert.equal(none.rtt, '-');
  assert.equal(none.loss, '-');
  assert.equal(none.path, '-');
  assert.equal(formatSample(sample({ rttMs: 301 })).warn, true);
  assert.equal(formatSample(sample({ packetLoss: 0.031 })).warn, true);
  assert.equal(formatSample(undefined).rtt, '-');
});

test('one record for the call: averages, maxima, duration and paths', () => {
  const s = new CallSummary();
  s.add(sample({ rttMs: null, packetLoss: null, timestamp: 1_000, bitrateUp: 0, bitrateDown: 0 }));
  s.add(sample({ rttMs: 40, packetLoss: 0.01, timestamp: 3_000 }));
  s.add(sample({ rttMs: 80, packetLoss: 0.05, timestamp: 5_000, connectionType: 'relay' }));
  assert.deepEqual(s.record(), {
    durationS: 4,
    samples: 3,
    rttMs: { avg: 60, max: 80 },
    loss: { avg: 0.03, max: 0.05 },
    kbpsUp: { avg: 600 },
    kbpsDown: { avg: 1000 },
    path: { udp: 2, relay: 1 },
  });
});

test('no samples: an empty record, nothing invented', () => {
  assert.deepEqual(new CallSummary().record(), {
    durationS: 0,
    samples: 0,
    rttMs: { avg: null, max: null },
    loss: { avg: null, max: null },
    kbpsUp: { avg: null },
    kbpsDown: { avg: null },
    path: {},
  });
});

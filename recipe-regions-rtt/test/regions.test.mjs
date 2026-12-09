import { test } from 'node:test';
import assert from 'node:assert/strict';

import { connectionLine, describeRtt, eachLimited, endpointsOf, likelyChoice, rank } from '../public/regions.js';

// In the shape of listRegions() of @purpleume/rtc.
const regions = [
  {
    id: 'global', name: 'Global', status: 'available', pingUrl: 'https://global.example/ping',
    edges: [
      { id: 'nrt1', name: 'Tokyo, JP', rtcUrl: 'wss://nrt1.example/rtc', pingUrl: 'https://nrt1.example/ping', pop: 'nrt' },
      { id: 'lhr1', name: 'London, GB', rtcUrl: 'wss://lhr1.example/rtc', pingUrl: 'https://lhr1.example/ping', pop: 'lhr' },
    ],
    cores: [
      { id: 'sjc', name: 'Fremont', status: 'available', rtcUrl: 'wss://sjc.example/rtc', pingUrl: 'https://sjc.example/ping' },
      { id: 'ams', name: 'Amsterdam', status: 'unavailable', rtcUrl: 'wss://ams.example/rtc', pingUrl: 'https://ams.example/ping' },
    ],
    moderation: { mode: 'local' },
  },
  { id: 'later', name: 'Later', status: 'planned', pingUrl: 'https://later.example/ping', edges: [], cores: [], moderation: { mode: 'none' } },
];

test('edges and usable cores of usable regions are measured; planned ones and unavailable cores are not', () => {
  const list = endpointsOf(regions);
  assert.deepEqual(list.map((e) => e.key), ['edge:nrt1', 'edge:lhr1', 'core:sjc']);
  assert.equal(list[0].pingUrl, 'https://nrt1.example/ping');
  assert.equal(list[2].kind, 'core');
  assert.deepEqual(endpointsOf(undefined), []);
  // An older server without cores.
  assert.deepEqual(endpointsOf([{ id: 'global', status: 'degraded', edges: [], pingUrl: 'x' }]), []);
});

test('ranking puts answering edges first, then cores, then failures', () => {
  const results = [
    { key: 'core:sjc', kind: 'core', rttMs: 20 },
    { key: 'edge:lhr1', kind: 'edge', rttMs: 140 },
    { key: 'edge:nrt1', kind: 'edge', rttMs: 25 },
    { key: 'edge:dead', kind: 'edge', rttMs: undefined },
  ];
  assert.deepEqual(rank(results).map((r) => r.key), ['edge:nrt1', 'edge:lhr1', 'core:sjc', 'edge:dead']);
  assert.equal(likelyChoice(results).key, 'edge:nrt1');
  // No edge answers: the best core.
  assert.equal(likelyChoice([{ key: 'edge:x', kind: 'edge' }, { key: 'core:sjc', kind: 'core', rttMs: 90 }]).key, 'core:sjc');
  assert.equal(likelyChoice([{ key: 'edge:x', kind: 'edge' }]), null);
});

test('words for round trips, and unsteady when the spread is wide next to the minimum', () => {
  assert.deepEqual(describeRtt({ rttMs: 30, minMs: 28, jitterMs: 2 }), { label: 'good', level: 'good' });
  assert.equal(describeRtt({ rttMs: 120, minMs: 110, jitterMs: 5 }).label, 'fair');
  assert.equal(describeRtt({ rttMs: 250, minMs: 240, jitterMs: 10 }).label, 'far');
  assert.equal(describeRtt({ rttMs: 70, minMs: 20, jitterMs: 45 }).label, 'good, unsteady');
  assert.deepEqual(describeRtt({}), { label: 'no answer', level: 'bad' });
});

test('the connection line names the endpoint from the table', () => {
  const results = [
    { kind: 'edge', id: 'nrt1', name: 'Tokyo, JP' },
    { kind: 'core', id: 'sjc', name: 'Fremont' },
  ];
  assert.equal(connectionLine({ url: 'wss://x', via: 'edge', edgeId: 'nrt1', rttMs: 23.4 }, results), 'Connected through Tokyo, JP (edge), 23 ms when chosen');
  assert.equal(connectionLine({ url: 'wss://x', via: 'core', coreId: 'sjc' }, results), 'Connected through Fremont (core)');
  assert.equal(connectionLine({ url: 'wss://x', via: 'home' }, results), 'Connected through the region\'s own address');
  assert.equal(connectionLine({ url: 'wss://x', via: 'edge', edgeId: 'new1' }, results), 'Connected through new1 (edge)');
  assert.equal(connectionLine(undefined), '');
});

test('eachLimited runs at most `limit` at a time and reports failures too', async () => {
  let running = 0;
  let most = 0;
  const seen = [];
  await eachLimited([1, 2, 3, 4, 5, 6], 2, async (n) => {
    running++;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 5));
    running--;
    if (n === 3) throw new Error('no answer');
    return n * 10;
  }, (r) => seen.push(r));
  assert.equal(most, 2);
  assert.equal(seen.length, 6);
  assert.equal(seen.find((r) => r.item === 3).error.message, 'no answer');
  assert.equal(seen.find((r) => r.item === 4).value, 40);
});

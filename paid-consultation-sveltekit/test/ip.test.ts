import assert from 'node:assert/strict';
import { test } from 'vitest';

import { isLoopback } from '../src/lib/server/ip.ts';

test('loopback addresses are not used for bans or limits: everyone on your computer shares them', () => {
  for (const ip of ['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1']) assert.equal(isLoopback(ip), true, ip);
  for (const ip of ['', '10.0.0.1', '203.0.113.7', '2001:db8::1', '::ffff:203.0.113.7', '1127.0.0.1']) assert.equal(isLoopback(ip), false, ip);
});

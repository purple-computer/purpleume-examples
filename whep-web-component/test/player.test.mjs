// The parts of whep-player.js that need no browser: it loads in Node because
// it registers the element only where customElements exists.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_ENDPOINT, WhepError, nextDelay, shouldRetry, whepUrl } from '../public/whep-player.js';

test('the WHEP URL carries identity and source as query parameters', () => {
  assert.equal(whepUrl(null), DEFAULT_ENDPOINT);
  assert.equal(whepUrl('https://global.rtc.purpleume.com/whep', { identity: 'speaker' }), 'https://global.rtc.purpleume.com/whep?identity=speaker');
  assert.equal(
    whepUrl(undefined, { identity: 'a b', source: 'screen  microphone' }),
    'https://global.rtc.purpleume.com/whep?identity=a+b&source=screen&source=microphone',
  );
  assert.equal(whepUrl(DEFAULT_ENDPOINT, { source: 'camera,microphone' }), `${DEFAULT_ENDPOINT}?source=camera&source=microphone`);
});

test('reconnect waits 1, 2, 4 ... up to 30 seconds', () => {
  const delays = [];
  let d = 0;
  for (let i = 0; i < 8; i++) delays.push((d = nextDelay(d)));
  assert.deepEqual(delays, [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
});

test('401 and 403 are final, other failures are tried again', () => {
  assert.equal(shouldRetry(401), false);
  assert.equal(shouldRetry(403), false);
  for (const s of [0, 400, 404, 429, 500, 503]) assert.equal(shouldRetry(s), true, String(s));
  assert.equal(new WhepError(403, 'forbidden: no subscribe').final, true);
  assert.equal(new WhepError(503, '').final, false);
  assert.equal(new WhepError(503, '').message, 'HTTP 503');
});

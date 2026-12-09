import { test } from 'node:test';
import assert from 'node:assert/strict';

import { autoJoinFrom, bannerText } from '../public/unlock.js';

test('a link with join=auto, a room and a name joins on load', () => {
  assert.deepEqual(autoJoinFrom('?room=Lobby&name=%20Ana%20&join=auto'), { room: 'lobby', name: 'Ana', watch: false });
  assert.deepEqual(autoJoinFrom('?room=lobby&name=Ana&join=auto&watch=1'), { room: 'lobby', name: 'Ana', watch: true });
});

test('anything else shows the normal page with a Join button', () => {
  assert.equal(autoJoinFrom(''), null);
  assert.equal(autoJoinFrom('?room=lobby&name=Ana'), null, 'no join=auto');
  assert.equal(autoJoinFrom('?room=lobby&join=auto'), null, 'no name');
  assert.equal(autoJoinFrom('?room=../x&name=Ana&join=auto'), null, 'bad room');
  assert.equal(autoJoinFrom(`?room=lobby&name=${'x'.repeat(41)}&join=auto`), null, 'name too long');
  assert.equal(autoJoinFrom('?room=lobby&name=a%0Ab&join=auto'), null, 'control character');
});

test('the banner text follows the number of blocked elements', () => {
  assert.equal(bannerText(0), '');
  assert.equal(bannerText(1), 'Your browser paused the sound of the call.');
  assert.equal(bannerText(3), 'Your browser paused 3 sounds of the call.');
});

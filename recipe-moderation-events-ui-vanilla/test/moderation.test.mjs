import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createFlags, describeModeration, describeRoomStatus, describeTrackStatus, ownBanner, statusLine, tileView } from '../public/moderation.js';

// Publications and events in the shapes of @purpleume/rtc.
const ana = { identity: 'guest-1', name: 'Ana' };
const pub = (moderation, extra = {}) => ({ sid: 'tr_1', source: 'camera', moderation, ...extra });

test('blur gets a caption, block and disconnect a cover, notify a badge', () => {
  assert.deepEqual(tileView(pub('flagged'), { category: 'violence', action: 'blur' }), { kind: 'caption', text: 'Blurred: violence' });
  assert.deepEqual(tileView(pub('flagged'), { category: 'sexual', action: 'block' }), { kind: 'cover', text: 'Hidden by moderation: sexual' });
  assert.equal(tileView(pub('flagged'), { category: 'dangerous', action: 'disconnect' }).kind, 'cover');
  assert.deepEqual(tileView(pub('flagged'), { category: 'violence', action: 'notify' }), { kind: 'badge', text: 'Flagged: violence' });
});

test('flagged before you joined: a cover without a category', () => {
  assert.deepEqual(tileView(pub('flagged'), undefined), { kind: 'cover', text: 'Hidden by moderation' });
});

test('checked, not checked, paused, and nothing for a track that is not moderated', () => {
  assert.deepEqual(tileView(pub('clear')), { kind: 'badge', text: 'Checked' });
  assert.equal(tileView(pub('unavailable')).text, 'Not checked by moderation right now');
  assert.equal(tileView(pub('paused', { moderationPause: { reason: 'quota' } })).text, 'Not checked by moderation (paused)');
  assert.equal(
    tileView(pub('paused', { moderationPause: { reason: 'quota', resumesAt: new Date('2027-01-01T00:00:00Z') } })).text,
    'Not checked by moderation (paused until 2027-01-01)',
  );
  assert.equal(tileView(pub('off')), null);
  assert.equal(tileView(pub('something-new')), null);
  assert.equal(tileView(undefined), null);
});

test('flags follow flagged and clear events, per track', () => {
  const flags = createFlags();
  flags.note({ state: 'flagged', category: 'violence', action: 'blur', publication: { sid: 'tr_1' } });
  flags.note({ state: 'flagged', category: 'sexual', action: 'block', publication: { sid: 'tr_2' } });
  assert.deepEqual(flags.get('tr_1'), { category: 'violence', action: 'blur' });
  flags.note({ state: 'clear', category: 'violence', action: 'blur', publication: { sid: 'tr_1' } });
  assert.equal(flags.get('tr_1'), undefined);
  // paused and resumed say nothing about a verdict.
  flags.note({ state: 'paused', reason: 'quota', publication: { sid: 'tr_2' } });
  assert.deepEqual(flags.get('tr_2'), { category: 'sexual', action: 'block' });
  flags.forget('tr_2');
  assert.equal(flags.get('tr_2'), undefined);
  flags.note({});
});

test('your own camera: a banner only while flagged', () => {
  assert.equal(ownBanner(pub('clear')), null);
  assert.match(ownBanner(pub('flagged'), { category: 'violence', action: 'blur' }), /see it blurred/);
  assert.match(ownBanner(pub('flagged'), { category: 'violence', action: 'block' }), /do not see it/);
  assert.equal(ownBanner(pub('flagged')), 'Your camera is flagged by moderation.');
  assert.equal(ownBanner(undefined), null);
});

test('log lines for the three moderation events', () => {
  assert.equal(
    describeModeration({ participant: ana, publication: pub('flagged'), state: 'flagged', category: 'violence', action: 'blur' }),
    'Ana: camera flagged for violence (blur)',
  );
  assert.equal(describeModeration({ participant: ana, publication: pub('clear'), state: 'clear', category: 'violence' }), 'Ana: camera cleared (violence)');
  assert.equal(describeModeration({ participant: { identity: 'guest-2' }, publication: pub('paused'), state: 'paused', reason: 'quota' }), 'guest-2: moderation paused (quota)');
  assert.equal(describeModeration({ participant: ana, publication: pub('clear'), state: 'resumed' }), 'Ana: moderation resumed');
  assert.equal(
    describeTrackStatus({ participant: ana, publication: pub('unavailable'), moderation: 'unavailable', reason: 'project_concurrency', failMode: 'open' }),
    'Ana: camera not analysed (project_concurrency, fail mode open)',
  );
  assert.equal(describeTrackStatus({ participant: ana, publication: pub('off'), moderation: 'off', failMode: 'open' }), 'Ana: camera no longer moderated');
  assert.equal(describeTrackStatus({ participant: ana, publication: pub('clear'), moderation: 'clear', failMode: 'open' }), 'Ana: camera analysed again');
  assert.equal(describeRoomStatus({ available: true, failMode: 'open', processedIn: 'global' }), 'Moderation available (in global)');
  assert.equal(describeRoomStatus({ available: false, failMode: 'closed' }), 'Moderation unavailable (fail mode closed)');
});

test('the status line says whether your video is checked, and why not', () => {
  assert.equal(statusLine({ videoModerated: true }, { available: true }), 'Your video is checked by moderation.');
  assert.match(statusLine({ videoModerated: false, unmoderatedReason: 'region_none' }, { available: true }), /region_none/);
  assert.match(statusLine({ videoModerated: false }, { available: false, failMode: 'closed' }), /unavailable/);
  assert.match(statusLine({ videoModerated: false }, { available: true }), /off for this project/);
});

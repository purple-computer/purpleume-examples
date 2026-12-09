import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MAX_AUTO_RETRIES, backoffMs, joinFailure, limitBanner, occupancy, rateLimitPauseMs, supportCode } from '../public/limits.js';

// The errors below have the fields of the SDK's PurpleumeError: code, reason,
// limit, retryAfterMs.

test('a full room says so, and is not retried by itself', () => {
  const s = joinFailure({ code: 'limit_exceeded', limit: 'room_participants' });
  assert.equal(s.title, 'This room is full');
  assert.equal(s.autoRetry, false);
  assert.equal(s.retry, true);
  assert.equal(s.forOwner, false);
});

test('the project limit and region capacity are told apart; only capacity retries by itself', () => {
  assert.equal(joinFailure({ code: 'limit_exceeded', limit: 'project_participants' }).title, 'Calls are busy right now');
  const busy = joinFailure({ code: 'region_at_capacity', reason: 'draining' });
  assert.equal(busy.autoRetry, true);
  assert.equal(joinFailure({ code: 'limit_exceeded', limit: 'project_participants' }).autoRetry, false);
});

test('limits only the site owner can fix are marked forOwner and show a neutral message', () => {
  for (const err of [
    { code: 'limit_exceeded', limit: 'free_allowance' },
    { code: 'limit_exceeded', limit: 'spending_limit' },
    { code: 'forbidden', reason: 'plan_resolution_limit' },
    { code: 'forbidden', reason: 'moderation_unavailable_in_region' },
    { code: 'forbidden', reason: 'free_allowance_exhausted' },
    { code: 'account_suspended' },
    { code: 'payment_method_required' },
  ]) {
    const s = joinFailure(err);
    assert.equal(s.forOwner, true, JSON.stringify(err));
    assert.doesNotMatch(s.detail, /allowance|spending|plan|suspend/i, 'the user is not told about the owner\'s billing');
  }
});

test('rate_limited waits retryAfterMs before Try again; a ban offers no retry', () => {
  assert.equal(joinFailure({ code: 'rate_limited', retryAfterMs: 4500 }).waitMs, 4500);
  assert.equal(joinFailure({ code: 'rate_limited' }).waitMs, 2000);
  const banned = joinFailure({ code: 'forbidden', reason: 'banned' });
  assert.equal(banned.retry, false);
  assert.equal(banned.title, 'You cannot join this room');
});

test('unknown codes, reasons and limits fall to a default that names them', () => {
  assert.match(joinFailure({ code: 'something_new' }).detail, /something_new/);
  assert.match(joinFailure({ code: 'limit_exceeded', limit: 'new_limit' }).detail, /new_limit/);
  assert.match(joinFailure({ code: 'forbidden', reason: 'new_reason' }).detail, /new_reason/);
  assert.equal(joinFailure(undefined).title, 'Could not join');
  assert.equal(joinFailure({ code: 'unauthorized' }).title, 'Your session has expired');
  assert.match(joinFailure({ code: 'connection_failed' }).detail, /network test/);
});

test('backoff doubles from a second up to 30 seconds, with jitter of 20 %', () => {
  const mid = () => 0.5;
  assert.equal(backoffMs(1, mid), 1000);
  assert.equal(backoffMs(2, mid), 2000);
  assert.equal(backoffMs(3, mid), 4000);
  assert.equal(backoffMs(10, mid), 30_000);
  assert.equal(backoffMs(1, () => 0), 800);
  assert.equal(backoffMs(1, () => 1), 1200);
  assert.ok(MAX_AUTO_RETRIES >= 1);
});

test('in-call banners per limit, with the message for limits the page does not know', () => {
  assert.match(limitBanner({ limit: 'publish_tracks' }), /sending as many tracks/);
  assert.match(limitBanner({ limit: 'subscribe_tracks' }), /some people are not shown/);
  assert.match(limitBanner({ limit: 'video_resolution' }), /quality/);
  assert.equal(limitBanner({ limit: 'unknown', message: 'too many' }), 'A limit of this call was reached: too many.');
  assert.equal(limitBanner(), 'A limit of this call was reached.');
});

test('rateLimited holds the controls for retryAfterMs, or a second', () => {
  assert.equal(rateLimitPauseMs({ retryAfterMs: 3000 }), 3000);
  assert.equal(rateLimitPauseMs({}), 1000);
  assert.equal(rateLimitPauseMs({ retryAfterMs: 0 }), 1000);
  assert.equal(rateLimitPauseMs(), 1000);
});

test('the support code has the code, the limit or reason, and the UTC time', () => {
  const at = new Date('2026-12-09T10:15:30.123Z');
  assert.equal(supportCode({ code: 'limit_exceeded', limit: 'room_participants' }, at), 'limit_exceeded/room_participants/20261209T101530Z');
  assert.equal(supportCode({ code: 'forbidden', reason: 'banned' }, at), 'forbidden/banned/20261209T101530Z');
  assert.equal(supportCode({}, at), 'unknown/-/20261209T101530Z');
});

test('occupancy uses the room limit the server sent, when it sent one', () => {
  assert.equal(occupancy(3, 10), '3 of 10 in the room');
  assert.equal(occupancy(3, 0), '3 in the room');
});

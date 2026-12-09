// What the page says when purpleUMe refuses or slows something down, and
// when to try again.
//
// No SDK import: index.html passes the PurpleumeError of Room.connect and the
// payloads of `limitExceeded` and `rateLimited`, and the tests pass plain
// objects with the same fields. Codes, reasons and limit names may grow in
// later versions of the SDK, so every switch has a default.

/** Automatic retries of a join refused with region_at_capacity. */
export const MAX_AUTO_RETRIES = 5;

/**
 * The screen for a join that failed: a title, a sentence, whether the page
 * may try again by itself (`autoRetry`), and whether the app's owner, not the
 * user, has to act (`forOwner`).
 */
export function joinFailure(err) {
  const code = err?.code ?? 'unknown';
  const reason = err?.reason;
  const limit = err?.limit;
  switch (code) {
    case 'limit_exceeded':
      switch (limit) {
        case 'room_participants':
          return screen('This room is full', 'Someone has to leave before you can join. Try again in a minute.');
        case 'project_participants':
          return screen('Calls are busy right now', 'Too many people are in calls at the moment. Try again in a few minutes.');
        case 'free_allowance':
        case 'spending_limit':
          return screen('Calls are paused', 'Calls on this site are paused for now. The site has been told.', { forOwner: true });
        default:
          return screen('You cannot join right now', `A limit was reached (${limit ?? 'unknown'}).`);
      }
    case 'region_at_capacity':
      // Worth retrying with backoff (unlike a full room).
      return screen('The service is busy', 'Trying again in a moment...', { autoRetry: true });
    case 'rate_limited':
      return screen('Too many attempts', 'Wait a moment, then try again.', { waitMs: err.retryAfterMs ?? 2000 });
    case 'forbidden':
      switch (reason) {
        case 'banned':
        case 'kicked':
          return screen('You cannot join this room', 'You were removed from this room.', { retry: false });
        case 'plan_resolution_limit':
        case 'room_resolution_mismatch':
        case 'moderation_unavailable_in_region':
        case 'free_allowance_exhausted':
        case 'spending_limit':
          return screen('Calls are not available', 'This site cannot start calls right now. The site has been told.', { forOwner: true });
        default:
          return screen('You cannot join this room', `The room refused the request (${reason ?? 'forbidden'}).`, { retry: false });
      }
    case 'account_suspended':
    case 'payment_method_required':
      return screen('Calls are not available', 'This site cannot start calls right now. The site has been told.', { forOwner: true });
    case 'unauthorized':
    case 'invalid_token':
      return screen('Your session has expired', 'Reload the page and join again.');
    case 'connection_failed':
    case 'timeout':
      return screen('Could not reach the call', 'Check your connection, or run the network test, and try again.');
    default:
      return screen('Could not join', `Something stopped the call (${code}).`);
  }
}

function screen(title, detail, { autoRetry = false, forOwner = false, waitMs = 0, retry = true } = {}) {
  return { title, detail, autoRetry, forOwner, waitMs, retry };
}

/** The wait before automatic retry number `attempt` (1-based): 1 s, 2 s, 4 s ... up to 30 s, with jitter. */
export function backoffMs(attempt, random = Math.random) {
  const base = Math.min(30_000, 1000 * 2 ** (attempt - 1));
  return Math.round(base * (0.8 + 0.4 * random()));
}

/** The banner for a `limitExceeded` event during the call. The room stays connected. */
export function limitBanner({ limit, message } = {}) {
  switch (limit) {
    case 'publish_tracks':
      return 'You are sending as many tracks as this call allows. Stop one before you add another.';
    case 'subscribe_tracks':
      return 'You are receiving as many videos as this call allows, so some people are not shown.';
    case 'video_resolution':
    case 'video_bitrate':
      return 'This call does not allow video at that quality.';
    default:
      return `A limit of this call was reached${message ? `: ${message}` : ''}.`;
  }
}

/** How long to hold the controls after a `rateLimited` event: retryAfterMs, or a second. */
export function rateLimitPauseMs({ retryAfterMs } = {}) {
  return typeof retryAfterMs === 'number' && retryAfterMs > 0 ? retryAfterMs : 1000;
}

/**
 * A code the user can quote to support: the error code, the limit or reason,
 * and the time in UTC, e.g. `limit_exceeded/room_participants/20261209T101530Z`.
 */
export function supportCode(err, now = new Date()) {
  const when = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return [err?.code ?? 'unknown', err?.limit ?? err?.reason ?? '-', when].join('/');
}

/** "3 of 10 in the room", from the participants and `room.limits.maxParticipants` (0: no limit sent). */
export function occupancy(count, max) {
  return max > 0 ? `${count} of ${max} in the room` : `${count} in the room`;
}

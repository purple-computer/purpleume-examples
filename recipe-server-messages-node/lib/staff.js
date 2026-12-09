// The staff check of the dashboard functions: a Bearer passcode. Replace it
// with your own sign-in and a staff role.
import { ApiError, ConnectionError } from '@purpleume/server';

import { allow, clientIp, ConfigError, json, same } from './http.js';
import { staffPasscode } from './purpleume.js';

/**
 * Runs a dashboard function for staff only: 401 without the passcode, 429
 * after too many requests, a 500 that says what to set, and purpleUMe's own
 * error code when the REST API refuses.
 */
export async function staffOnly(request, run) {
  try {
    // The dashboard refreshes every 5 seconds: 60 requests a minute is plenty,
    // and far too few to guess a passcode of 12 characters or more.
    if (!allow(`staff:${clientIp(request)}`, 60, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
    const given = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
    if (!given || !same(given, staffPasscode())) return json({ error: 'staff passcode required' }, 401);
    return await run();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    if (err instanceof ApiError && err.code === 'not_found') return json({ error: 'not open' }, 404);
    if (err instanceof ApiError) return json({ error: err.code, requestId: err.requestId }, err.status >= 500 ? 502 : err.status);
    if (err instanceof ConnectionError) return json({ error: 'purpleUMe could not be reached' }, 502);
    throw err;
  }
}

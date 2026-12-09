// The admin check: a Bearer passcode. Replace it with your own sign-in and an
// admin role; changing moderation changes every room of the project.
import { ApiError, ConnectionError } from '@purpleume/server';

import { allow, clientIp, ConfigError, json, same } from './http.js';
import { adminPasscode } from './purpleume.js';

/**
 * Runs a function for admins only: 401 without the passcode, 429 after too
 * many requests, a 500 that says what to set, and purpleUMe's own error code
 * when the REST API refuses.
 */
export async function adminOnly(request, run) {
  try {
    if (!allow(`admin:${clientIp(request)}`, 30, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
    const given = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
    if (!given || !same(given, adminPasscode())) return json({ error: 'admin passcode required' }, 401);
    return await run();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    if (err instanceof ApiError) return json({ error: err.code, message: err.message, requestId: err.requestId }, err.status >= 500 ? 502 : err.status);
    if (err instanceof ConnectionError) return json({ error: 'purpleUMe could not be reached' }, 502);
    throw err;
  }
}

// The organizer check: the passcode as a Bearer token. Replace it with your
// own sign-in, and decide which rooms each organizer may invite to.
import { ApiError, ConnectionError } from '@purpleume/server';

import { hostPasscode } from './config.js';
import { allow, clientIp, ConfigError, json, same } from './http.js';

export async function hostOnly(request, run) {
  try {
    if (!allow(`host:${clientIp(request)}`, 60, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
    const given = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
    if (!given || !same(given, hostPasscode())) return json({ error: 'organizer passcode required' }, 401);
    return await run();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    if (err instanceof ApiError) return json({ error: err.code, requestId: err.requestId }, err.status >= 500 ? 502 : err.status);
    if (err instanceof ConnectionError) return json({ error: 'purpleUMe could not be reached' }, 502);
    throw err;
  }
}

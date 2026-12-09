// The check in front of every console function: the passcode as a Bearer
// token. Replace it with your own sign-in and a staff role.
import { ApiError, ConnectionError, isValidIdentity, isValidRoom } from '@purpleume/server';

import { allow, clientIp, ConfigError, json, readJson, same } from './http.js';
import { adminPasscode } from './purpleume.js';

/** A request the console function refuses before calling purpleUMe. */
export class BadInput extends Error {}

/**
 * Runs a console function for staff only: 401 without the passcode, 429
 * after too many requests, a 500 that says what to set, and purpleUMe's own
 * error code when the REST API refuses. `run` gets the parsed JSON body.
 */
export async function adminOnly(request, run) {
  try {
    // The console refreshes every 5 seconds: 60 requests a minute is plenty,
    // and far too few to guess a passcode of 12 characters or more.
    if (!allow(`admin:${clientIp(request)}`, 60, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
    const given = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
    if (!given || !same(given, adminPasscode())) return json({ error: 'wrong passcode' }, 401);
    const body = request.method === 'POST' ? ((await readJson(request)) ?? {}) : {};
    return await run(body);
  } catch (err) {
    if (err instanceof BadInput) return json({ error: err.message }, 400);
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    if (err instanceof ApiError) return json({ error: err.code, message: err.message, requestId: err.requestId }, err.status >= 500 ? 502 : err.status);
    if (err instanceof ConnectionError) return json({ error: 'purpleUMe could not be reached' }, 502);
    throw err;
  }
}

export function roomOf(body) {
  if (!isValidRoom(body.room)) throw new BadInput('room is required');
  return body.room;
}

export function identityOf(body) {
  if (!isValidIdentity(body.identity)) throw new BadInput('identity is required');
  return body.identity;
}

/** Each action, for your records: who did what to whom. Keep it in your database. */
export function audit(request, action, details) {
  console.log(JSON.stringify({ event: 'admin_action', action, ...details, ip: clientIp(request), at: new Date().toISOString() }));
}

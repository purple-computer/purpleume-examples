// POST /api/token {"room", "name", "passcode"?, "hostKey"?}: a connection
// token, unless the caller is banned from this room or from every room.
//
// The identity comes from the browser's signed cookie (lib/identity.js), so
// it stays the same when a banned person comes back. With the right
// HOST_PASSCODE the caller is a host of the room and gets a hostKey, which
// /api/ban, /api/bans and /api/unban ask for.
import { allow, clientIp, json, readJson, same } from '../lib/http.js';
import { activeBan } from '../lib/bans.js';
import { handle } from '../lib/errors.js';
import { hostKeyFor, identityFor, isHostKey } from '../lib/identity.js';
import { accessToken, hostPasscode } from '../lib/purpleume.js';

export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
export const NAME_MAX = 40;

/** The checked input, or an error message. */
export function parse(body) {
  const room = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!ROOM_RE.test(room)) return { error: 'room: 3 to 64 lowercase letters, digits or dashes' };
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  const passcode = typeof body.passcode === 'string' && body.passcode !== '' ? body.passcode : undefined;
  return { room, name, passcode, hostKey: body.hostKey ?? undefined };
}

export async function POST(request) {
  const ip = clientIp(request);
  if (!allow(`token:${ip}`, 10, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
  return handle(async () => {
    const input = parse(await readJson(request));
    if (input.error) return json({ error: input.error }, 400);
    const { identity, setCookie } = identityFor(request);
    const withCookie = (response) => {
      if (setCookie) response.headers.append('set-cookie', setCookie);
      return response;
    };

    // Your ban list first: no token at all for a banned identity.
    const ban = await activeBan(input.room, identity);
    if (ban) {
      return withCookie(json({ error: 'banned', until: new Date(ban.until).toISOString(), everywhere: ban.everywhere }, 403));
    }

    let host = false;
    if (input.hostKey !== undefined) {
      // The SDK reconnects (getToken): a host stays a host.
      host = isHostKey(input.room, identity, input.hostKey);
    } else if (input.passcode !== undefined) {
      // Few tries per IP address, so the passcode cannot be found by trying.
      if (!allow(`passcode:${ip}`, 5, 600_000)) return json({ error: 'too many requests, slow down' }, 429);
      if (!same(input.passcode, hostPasscode())) return json({ error: 'wrong host passcode' }, 401);
      host = true;
    }

    const token = accessToken().mint({
      room: input.room,
      identity,
      name: input.name,
      metadata: JSON.stringify({ role: host ? 'host' : 'guest' }),
      // Short: purpleUMe's own ban lasts until the tokens issued for the
      // identity expire, and a short token also lets this route decide again soon.
      ttl: 600,
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return withCookie(json({ token, identity, role: host ? 'host' : 'guest', hostKey: host ? hostKeyFor(input.room, identity) : undefined }));
  });
}

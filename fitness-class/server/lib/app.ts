// The routes of the class server, written against the web's Request and
// Response: the same code runs as a Vercel Function (api/index.ts) and as a
// Node.js server (server.ts, for Docker and Railway).
import { randomBytes } from 'node:crypto';

import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';

import { ConfigError } from './errors.js';
import { bearer, body, cleanName, clientIp, handle, json, samePasscode, tooMany } from './http.js';
import { seal, unseal } from './session.js';

export type Role = 'instructor' | 'member';
export type Session = { class: string; identity: string; name: string; role: Role };

/** The instructor's identity. The app puts this participant on the stage. */
export const INSTRUCTOR = 'instructor';
/** Seconds a token is valid for joining. The SDK asks for a new one through getToken when it reconnects. */
export const TTL = 600;

const CLASS = /^[a-z0-9-]{3,32}$/;
/** The room of a class. The app sends the class name; the server makes the room name. */
export const roomOf = (className: string) => `fitness-${className}`;

/** What the class control routes need from the REST API. Tests pass a fake. */
export type Rest = Pick<PurpleumeClient, 'participants' | 'rooms'>;

function apiSecret(): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

let cached: { secret: string; token: AccessToken; client: PurpleumeClient } | undefined;
function purpleume() {
  const secret = apiSecret();
  if (cached?.secret !== secret) {
    cached = { secret, token: new AccessToken({ apiSecret: secret }), client: new PurpleumeClient({ apiSecret: secret }) };
  }
  return cached;
}

/** not_found: the member had already left, or the class had already ended. */
async function ignoreNotFound(request: Promise<void>): Promise<void> {
  try {
    await request;
  } catch (err) {
    if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
  }
}

/** A connection token for the class: everything in it comes from the signed session. */
export function mint(session: Session): string {
  return purpleume().token.mint({
    room: roomOf(session.class),
    identity: session.identity,
    name: session.name,
    ttl: TTL,
    // Written out: a token without grants allows everything. Members are on
    // camera too, so the instructor sees the whole class; the Flutter SDK
    // publishes the camera and the microphone and sends no messages.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  });
}

/**
 * Mutes every member's microphone, so the class hears the instructor and the
 * music only. A mute from the server holds until the room closes, even if the
 * member publishes again or rejoins; only the server lifts it (/api/class/unmute).
 */
export async function muteMembers(rest: Rest, className: string): Promise<number> {
  const room = roomOf(className);
  let muted = 0;
  for await (const p of rest.participants.listAll(room)) {
    if (p.identity === INSTRUCTOR) continue;
    await ignoreNotFound(rest.participants.mute(room, p.identity, { muted: true, sources: ['microphone'] }));
    muted++;
  }
  return muted;
}

export async function app(request: Request, rest?: Rest): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } });
  if (request.method !== 'POST') return json({ error: 'not found' }, 404);

  return handle(async () => {
    // POST /api/join { class, name, passcode }: the passcode decides the role.
    // The server makes the identity and seals it with the class and the role
    // into a session the app keeps; the app never picks an identity.
    if (pathname === '/api/join') {
      const ip = clientIp(request);
      if (ip && tooMany(`join:${ip}`, 20, 600)) return json({ error: 'too many tries, wait a few minutes' }, 429);
      const b = await body(request);
      const className = typeof b.class === 'string' ? b.class.trim().toLowerCase() : '';
      if (!CLASS.test(className)) return json({ error: 'class: 3 to 32 lowercase letters, digits and -' }, 400);
      const name = cleanName(b.name);
      if (!name) return json({ error: 'enter your name' }, 400);
      let session: Session;
      if (samePasscode(b.passcode, 'INSTRUCTOR_PASSCODE')) {
        session = { class: className, identity: INSTRUCTOR, name, role: 'instructor' };
      } else if (samePasscode(b.passcode, 'MEMBER_PASSCODE')) {
        session = { class: className, identity: `member-${randomBytes(8).toString('hex')}`, name, role: 'member' };
      } else {
        return json({ error: 'wrong passcode' }, 403);
      }
      return json({ session: seal(session), identity: session.identity, role: session.role });
    }

    const session = unseal<Session>(bearer(request));
    if (!session) return json({ error: 'join the class first' }, 401);

    // POST /api/token: a token for the class. The app calls it to join, and
    // again when the SDK reconnects.
    if (pathname === '/api/token') return json({ token: mint(session) });

    // Class control: the instructor only.
    if (!pathname.startsWith('/api/class/')) return json({ error: 'not found' }, 404);
    if (session.role !== 'instructor') return json({ error: 'only the instructor can do this' }, 403);
    const api = rest ?? purpleume().client;
    const room = roomOf(session.class);

    if (pathname === '/api/class/mute-members') return json({ muted: await muteMembers(api, session.class) });
    if (pathname === '/api/class/end') {
      // Disconnects everyone; the room ends.
      await ignoreNotFound(api.rooms.close(room));
      return json({ ended: true });
    }

    const identity = (await body(request)).identity;
    if (typeof identity !== 'string' || !/^member-[0-9a-f]{16}$/.test(identity)) return json({ error: 'no such member' }, 400);
    if (pathname === '/api/class/unmute') {
      await ignoreNotFound(api.participants.mute(room, identity, { muted: false, sources: ['microphone'] }));
      return json({ unmuted: identity });
    }
    if (pathname === '/api/class/remove') {
      // With ban: true the member cannot rejoin until their token expires; the
      // session can mint a new one, so in your app also stop issuing tokens to them.
      await ignoreNotFound(api.participants.remove(room, identity, { ban: true }));
      return json({ removed: identity });
    }
    return json({ error: 'not found' }, 404);
  });
}

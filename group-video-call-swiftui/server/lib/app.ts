// The routes of the meeting server, written against the web's Request and
// Response: the same code runs as a Vercel Function (api/index.ts) and as a
// Node.js server (server.ts, for Docker and Railway).
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { ConfigError } from './errors.js';
import { bearer, body, cleanName, handle, json, passcodeMatches } from './http.js';
import { newMeetingId, roomOf } from './meetings.js';
import { seal, unseal } from './session.js';

export type Attendee = { meeting: string; identity: string; name: string };

/** Seconds a token is valid for joining. The SDK asks for a new one through getToken when it reconnects. */
export const TTL = 600;

let signer: { secret: string; token: AccessToken } | undefined;
function accessToken(): AccessToken {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  if (signer?.secret !== secret) signer = { secret, token: new AccessToken({ apiSecret: secret }) };
  return signer.token;
}

export async function app(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } });
  if (request.method !== 'POST') return json({ error: 'not found' }, 404);

  return handle(async () => {
    // POST /api/meetings { passcode }: a new meeting id. The passcode stands
    // in for your sign-in: in your app, signed-in users create meetings.
    if (pathname === '/api/meetings') {
      if (!passcodeMatches('HOST_PASSCODE', (await body(request)).passcode)) return json({ error: 'wrong passcode' }, 403);
      return json({ id: newMeetingId() });
    }

    const m = pathname.match(/^\/api\/meetings\/([^/]+)\/(join|token)$/);
    if (!m) return json({ error: 'not found' }, 404);
    const meeting = decodeURIComponent(m[1]).trim().toLowerCase();
    const room = roomOf(meeting);
    if (!room) return json({ error: 'no such meeting' }, 404);

    // POST /api/meetings/<id>/join { name }: anyone with the meeting id enters
    // a name. The server makes the identity and seals it with the meeting into
    // a session the app keeps; the app never picks a room or an identity.
    if (m[2] === 'join') {
      const name = cleanName((await body(request)).name);
      if (!name) return json({ error: 'enter your name' }, 400);
      const attendee: Attendee = { meeting, identity: `u-${randomUUID()}`, name };
      return json({ session: seal(attendee), identity: attendee.identity });
    }

    // POST /api/meetings/<id>/token with the session as Bearer: a token for
    // the meeting's room. The app calls it to join and again when the SDK
    // reconnects.
    const attendee = unseal<Attendee>(bearer(request));
    if (!attendee) return json({ error: 'enter your name first' }, 401);
    // A session from another meeting does not open this one.
    if (attendee.meeting !== meeting) return json({ error: 'enter your name for this meeting' }, 403);

    const token = accessToken().mint({
      // Both from the server: the room from the signed meeting id, the
      // identity and the name from the signed session.
      room,
      identity: attendee.identity,
      name: attendee.name,
      ttl: TTL,
      // Written out: a token without grants allows everything. The app
      // publishes the camera, the microphone and a share of the whole screen
      // (MediaProjection), and sends no messages.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false },
    });
    return json({ token });
  });
}

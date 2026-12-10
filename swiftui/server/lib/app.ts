// The routes of the token server, written against the web's Request and
// Response: the same code runs as a Vercel Function (api/index.ts) and as a
// Node.js server (server.ts, for Docker and Railway).
//
//   POST /api/sign-in { passcode, name }  -> { session, identity }
//   POST /api/token   { room }  (Authorization: Bearer <session>) -> { token }
//   GET  /healthz
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { ConfigError } from './errors.js';
import { bearer, body, cleanName, handle, json, passcodeMatches } from './http.js';
import { seal, unseal } from './session.js';

export type Caller = { identity: string; name: string };

/** Seconds a token is valid for joining. The SDK asks for a new one through getToken when it reconnects. */
export const TTL = 600;

/** The same rule as the app (Core/Sources/CallCore/CallLogic.swift): letters, digits, - and _, up to 64. */
const ROOM = /^[A-Za-z0-9_-]{1,64}$/;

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
    // POST /api/sign-in { passcode, name }: the passcode stands in for your
    // sign-in. The server makes the identity and seals it with the name into
    // a session the app keeps and sends back as Bearer.
    if (pathname === '/api/sign-in') {
      const b = await body(request);
      if (!passcodeMatches('CALL_PASSCODE', b.passcode)) return json({ error: 'wrong passcode' }, 403);
      const name = cleanName(b.name);
      if (!name) return json({ error: 'enter your name' }, 400);
      const caller: Caller = { identity: `u-${randomUUID()}`, name };
      return json({ session: seal(caller), identity: caller.identity });
    }

    // POST /api/token { room }: a token for that room, for whoever holds a
    // session. The app calls it to join and again when the SDK reconnects.
    if (pathname === '/api/token') {
      const caller = unseal<Caller>(bearer(request));
      if (!caller) return json({ error: 'sign in first' }, 401);
      const room = (await body(request)).room;
      if (typeof room !== 'string' || !ROOM.test(room)) return json({ error: 'a room name is letters, digits, - and _' }, 400);
      const token = accessToken().mint({
        room,
        // From the signed session, never from the request body.
        identity: caller.identity,
        name: caller.name,
        ttl: TTL,
        // Written out: a token without grants allows everything. The app
        // publishes the camera and the microphone and sends no messages.
        grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
      });
      return json({ token });
    }

    return json({ error: 'not found' }, 404);
  });
}

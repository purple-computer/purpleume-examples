// One Bun process for a video call app:
//   GET  /               the call page: index.html, bundled by Bun with call.ts and @purpleume/rtc
//   POST /api/session    sign in: name, room and passcode -> a signed cookie
//   POST /api/token      the cookie -> a connection token, signed with @purpleume/server
//   POST /api/webhooks   room.started and room.finished
//   GET  /healthz        200
import { AccessToken, keyIdFromSecret } from '@purpleume/server';

import page from './index.html';
import { COOKIE, SESSION_SECONDS, openSession, samePasscode, sealSession } from './session.ts';
import { SeenIds, receiveWebhook } from './webhooks.ts';

export type Config = { apiSecret: string; passcode: string; webhookSecret: string };

const ROOM_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export function configError(c: Config): string | null {
  try {
    keyIdFromSecret(c.apiSecret);
  } catch {
    return 'Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)';
  }
  if (c.passcode.length < 12) return 'Set ROOM_PASSCODE to at least 12 characters';
  return null;
}

// Cookies are sent with a cross-site form post unless SameSite says no, and a
// form cannot send application/json: together they keep other sites out.
const isJson = (req: Request) => (req.headers.get('content-type') ?? '').startsWith('application/json');

export function startServer(c: Config, port: number) {
  const problem = configError(c);
  // Tokens are signed here with the key derived from the secret: no request to purpleUMe.
  const tokens = problem ? null : new AccessToken({ apiSecret: c.apiSecret });
  // The cookie's HMAC key, derived from the API key secret so this example needs no other secret.
  const sessionKey = new Bun.CryptoHasher('sha256').update(`bun-server session v1:${c.apiSecret}`).digest('hex');
  const seen = new SeenIds();

  return Bun.serve({
    port,
    hostname: '0.0.0.0',
    routes: {
      '/': page,
      '/healthz': new Response('ok'),

      '/api/session': {
        async POST(req) {
          if (problem) return json({ error: problem }, 500);
          const body = isJson(req) ? await req.json().catch(() => null) : null;
          if (typeof body?.room !== 'string' || typeof body?.name !== 'string' || typeof body?.passcode !== 'string') {
            return json({ error: 'Send JSON with room, name and passcode' }, 400);
          }
          // Who: whoever knows the passcode. Replace this with your own sign-in.
          if (!samePasscode(body.passcode, c.passcode)) return json({ error: 'Wrong passcode' }, 401);
          // Which room: any valid name here. Decide it from your own data in your application.
          if (!ROOM_RE.test(body.room)) return json({ error: 'room must be 1-128 characters of A-Z a-z 0-9 _ . : -' }, 400);
          // The server picks the identity, so nobody can join as someone else.
          const identity = `guest-${crypto.randomUUID().slice(0, 8)}`;
          const name = body.name.trim().slice(0, 64) || 'Guest';
          const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
          req.cookies.set(COOKIE, sealSession(sessionKey, { identity, name, room: body.room, exp }), {
            path: '/',
            httpOnly: true,
            sameSite: 'strict',
            maxAge: SESSION_SECONDS,
            secure: req.headers.get('x-forwarded-proto') === 'https',
          });
          return json({ identity, room: body.room });
        },
      },

      '/api/token': {
        POST(req) {
          if (problem || !tokens) return json({ error: problem }, 500);
          if (!isJson(req)) return json({ error: 'Send Content-Type: application/json' }, 415);
          const session = openSession(sessionKey, req.cookies.get(COOKIE));
          if (!session) return json({ error: 'Sign in first' }, 401);
          // purpleume:excerpt start
          // The room and the identity come from the session, never from the request body.
          const token = tokens.mint({
            room: session.room,
            identity: session.identity,
            name: session.name,
            ttl: 600, // seconds to join; people already in the room stay when it expires
            // Written out: anything left out of grants is allowed.
            grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
          });
          return json({ token, room: session.room, identity: session.identity });
          // purpleume:excerpt end
        },
      },

      '/api/webhooks': {
        POST: (req) => receiveWebhook(req, c.webhookSecret, seen),
      },
    },
    fetch: () => json({ error: 'not found' }, 404),
  });
}

if (import.meta.main) {
  // Bun reads .env by itself while you develop; in production the host sets these.
  const config: Config = {
    apiSecret: Bun.env.PURPLEUME_API_SECRET ?? '',
    passcode: Bun.env.ROOM_PASSCODE ?? '',
    webhookSecret: Bun.env.PURPLEUME_WEBHOOK_SECRET ?? '',
  };
  // Started anyway, so /healthz answers; /api/* says what is missing.
  const problem = configError(config);
  if (problem) console.error(problem);
  const server = startServer(config, Number(Bun.env.PORT || 8080));
  console.log(`Listening on ${server.url}`);
}

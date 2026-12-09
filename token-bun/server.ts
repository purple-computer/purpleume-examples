// A purpleUMe token endpoint on Bun.serve, without a purpleUMe SDK:
//   GET  /              the join page: index.html, bundled by Bun with app.ts and @purpleume/rtc
//   POST /api/session   sign in: name, room and passcode -> a signed cookie
//   POST /api/token     the cookie -> a connection token for that room
//   GET  /healthz       200
import page from './index.html';
import { COOKIE, SESSION_SECONDS, openSession, samePasscode, sealSession } from './session.ts';
import { ROOM_RE, RestError, keyIdFromSecret, mintLocally, mintWithRest } from './token.ts';
import type { Grants } from './token.ts';

export type Config = {
  /** API key secret (pum_sk_...). */
  secret: string;
  /** The sign-in's passcode, at least 12 characters: a stand-in for your own sign-in. */
  passcode: string;
  /** "local" (sign here, the default) or "rest" (POST /v1/tokens). */
  mode: string;
};

/** Seconds a token may be used to join. People in the room stay when it expires. */
const TOKEN_TTL = 600;
// Written out: anything left out of grants is allowed.
const GRANTS: Grants = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false };

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export function configError(c: Config): string | null {
  try {
    keyIdFromSecret(c.secret);
  } catch {
    return 'Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)';
  }
  if (!c.passcode || c.passcode.length < 12) return 'Set ROOM_PASSCODE to at least 12 characters';
  if (c.mode !== 'local' && c.mode !== 'rest') return 'TOKEN_MODE is "local" or "rest"';
  return null;
}

// Cookies are sent with a cross-site form post unless SameSite says no, and a
// form cannot send application/json: together they keep other sites out.
async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) return null;
  const body = await req.json().catch(() => null);
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

export function startServer(c: Config, port: number) {
  const problem = configError(c);
  return Bun.serve({
    port,
    hostname: '0.0.0.0',
    routes: {
      '/': page,
      '/healthz': new Response('ok'),

      '/api/session': {
        // { room, name, passcode }: signs in to one room.
        async POST(req) {
          if (problem) return json({ error: problem }, 500);
          const body = await readJson(req);
          if (!body || typeof body.room !== 'string' || typeof body.name !== 'string' || typeof body.passcode !== 'string') {
            return json({ error: 'Send JSON with room, name and passcode' }, 400);
          }
          // Who: whoever knows the passcode. Replace this with your own sign-in.
          if (!(await samePasscode(body.passcode, c.passcode))) return json({ error: 'Wrong passcode' }, 401);
          // Which room: any valid name here. Decide it from your own data in your application.
          if (!ROOM_RE.test(body.room)) return json({ error: 'room must be 1-128 characters of A-Z a-z 0-9 _ . : -' }, 400);
          const name = body.name.trim().slice(0, 64) || 'Guest';
          // The server picks the identity, so nobody can join as someone else.
          const identity = `guest-${Buffer.from(crypto.getRandomValues(new Uint8Array(4))).toString('hex')}`;
          const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
          // req.cookies is Bun's cookie map: what is set here goes out with the response.
          req.cookies.set(COOKIE, await sealSession(c.secret, { identity, name, room: body.room, exp }), {
            path: '/',
            httpOnly: true,
            sameSite: 'strict',
            maxAge: SESSION_SECONDS,
            secure: new URL(req.url).protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https',
          });
          return json({ identity, room: body.room });
        },
        DELETE(req) {
          req.cookies.delete({ name: COOKIE, path: '/' });
          return json({});
        },
      },

      '/api/token': {
        // A token for the room and identity in the session cookie.
        async POST(req) {
          if (problem) return json({ error: problem }, 500);
          if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) {
            return json({ error: 'Send Content-Type: application/json' }, 415);
          }
          const session = await openSession(c.secret, req.cookies.get(COOKIE) ?? undefined);
          if (!session) return json({ error: 'Sign in first' }, 401);
          const options = { room: session.room, identity: session.identity, name: session.name, ttl: TOKEN_TTL, grants: GRANTS };
          try {
            const token = c.mode === 'rest' ? await mintWithRest(c.secret, options) : await mintLocally(c.secret, options);
            return json({ token, room: session.room, identity: session.identity });
          } catch (err) {
            if (err instanceof RestError || (err instanceof DOMException && err.name === 'TimeoutError')) {
              console.error(err.message);
              return json({ error: err.message }, 502);
            }
            throw err;
          }
        },
      },
    },
    fetch: () => json({ error: 'not found' }, 404),
  });
}

if (import.meta.main) {
  // Bun reads .env by itself while you develop; in production the host sets these.
  const config: Config = {
    secret: Bun.env.PURPLEUME_API_SECRET ?? '',
    passcode: Bun.env.ROOM_PASSCODE ?? '',
    mode: Bun.env.TOKEN_MODE || 'local',
  };
  // Started anyway, so /healthz answers; /api/* says what is missing.
  const problem = configError(config);
  if (problem) console.error(problem);
  const server = startServer(config, Number(Bun.env.PORT || 8080));
  console.log(`Listening on ${server.url}`);
}

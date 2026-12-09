// The Worker: a sign-in that sets a signed cookie, and POST /api/token that
// turns that cookie into a purpleUMe connection token. The page in public/ is
// served by Workers static assets; requests that match no file come here.
import { COOKIE, SESSION_SECONDS, openSession, readCookie, samePasscode, sealSession } from './session';
import { ROOM_RE, RestError, keyIdFromSecret, mintLocally, mintWithRest } from './token';
import type { Grants } from './token';

export interface Env {
  ASSETS: Fetcher;
  /** API key secret (pum_sk_...): `wrangler secret put PURPLEUME_API_SECRET`. */
  PURPLEUME_API_SECRET: string;
  /** The sign-in's passcode, at least 12 characters: `wrangler secret put ROOM_PASSCODE`. */
  ROOM_PASSCODE: string;
  /** "local" (sign here, the default) or "rest" (POST /v1/tokens). */
  TOKEN_MODE?: string;
}

/** Seconds a token may be used to join. People in the room stay when it expires. */
const TOKEN_TTL = 600;
// Written out: anything left out of grants is allowed.
const GRANTS: Grants = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });

function configError(env: Env): string | null {
  try {
    keyIdFromSecret(env.PURPLEUME_API_SECRET);
  } catch {
    return 'Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)';
  }
  if (!env.ROOM_PASSCODE || env.ROOM_PASSCODE.length < 12) return 'Set ROOM_PASSCODE to at least 12 characters';
  if (env.TOKEN_MODE && env.TOKEN_MODE !== 'local' && env.TOKEN_MODE !== 'rest') return 'TOKEN_MODE is "local" or "rest"';
  return null;
}

// Cookies are sent with a cross-site form post unless SameSite says no, and a
// form cannot send application/json: together they keep other sites out.
async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return null;
  const body = await request.json().catch(() => null);
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

/** POST /api/session { room, name, passcode }: signs in to one room. */
async function signIn(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  if (!body || typeof body.room !== 'string' || typeof body.name !== 'string' || typeof body.passcode !== 'string') {
    return json({ error: 'Send JSON with room, name and passcode' }, 400);
  }
  // Who: whoever knows the passcode. Replace this with your own sign-in.
  if (!(await samePasscode(body.passcode, env.ROOM_PASSCODE))) return json({ error: 'Wrong passcode' }, 401);
  // Which room: any valid name here. Decide it from your own data in your application.
  if (!ROOM_RE.test(body.room)) return json({ error: 'room must be 1-128 characters of A-Z a-z 0-9 _ . : -' }, 400);
  const name = body.name.trim().slice(0, 64) || 'Guest';
  // The server picks the identity, so nobody can join as someone else.
  const identity = `guest-${[...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const value = await sealSession(env.PURPLEUME_API_SECRET, { identity, name, room: body.room, exp });
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return json({ identity, room: body.room }, 200, {
    'set-cookie': `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_SECONDS}${secure}`,
  });
}

/** POST /api/token: a token for the room and identity in the session cookie. */
async function token(request: Request, env: Env): Promise<Response> {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) {
    return json({ error: 'Send Content-Type: application/json' }, 415);
  }
  const session = await openSession(env.PURPLEUME_API_SECRET, readCookie(request, COOKIE));
  if (!session) return json({ error: 'Sign in first' }, 401);
  const options = { room: session.room, identity: session.identity, name: session.name, ttl: TOKEN_TTL, grants: GRANTS };
  try {
    const signed =
      env.TOKEN_MODE === 'rest'
        ? await mintWithRest(env.PURPLEUME_API_SECRET, options)
        : await mintLocally(env.PURPLEUME_API_SECRET, options);
    return json({ token: signed, room: session.room, identity: session.identity });
  } catch (err) {
    if (err instanceof RestError) {
      console.error(err.message);
      return json({ error: err.message }, 502);
    }
    throw err;
  }
}

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/healthz') return new Response('ok', { headers: { 'content-type': 'text/plain' } });
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    const problem = configError(env);
    if (problem) return json({ error: problem }, 500);
    if (pathname === '/api/session' && request.method === 'POST') return signIn(request, env);
    if (pathname === '/api/session' && request.method === 'DELETE') {
      return json({}, 200, { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0` });
    }
    if (pathname === '/api/token' && request.method === 'POST') return token(request, env);
    return json({ error: 'not found' }, 404);
  },
} satisfies ExportedHandler<Env>;

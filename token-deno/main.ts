// A purpleUMe token endpoint on Deno.serve, without a purpleUMe SDK:
//   GET  /              the join page (public/index.html)
//   POST /api/session   sign in: name, room and passcode -> a signed cookie
//   POST /api/token     the cookie -> a connection token for that room
//   GET  /healthz       200
import { COOKIE, openSession, readCookie, samePasscode, sealSession, SESSION_SECONDS } from './session.ts';
import { keyIdFromSecret, mintLocally, mintWithRest, RestError, ROOM_RE } from './token.ts';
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

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });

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
async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return null;
  const body = await request.json().catch(() => null);
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

/** POST /api/session { room, name, passcode }: signs in to one room. */
async function signIn(request: Request, c: Config): Promise<Response> {
  const body = await readJson(request);
  if (!body || typeof body.room !== 'string' || typeof body.name !== 'string' || typeof body.passcode !== 'string') {
    return json({ error: 'Send JSON with room, name and passcode' }, 400);
  }
  // Who: whoever knows the passcode. Replace this with your own sign-in.
  if (!(await samePasscode(body.passcode, c.passcode))) return json({ error: 'Wrong passcode' }, 401);
  // Which room: any valid name here. Decide it from your own data in your application.
  if (!ROOM_RE.test(body.room)) return json({ error: 'room must be 1-128 characters of A-Z a-z 0-9 _ . : -' }, 400);
  const name = body.name.trim().slice(0, 64) || 'Guest';
  // The server picks the identity, so nobody can join as someone else.
  const identity = `guest-${[...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const value = await sealSession(c.secret, { identity, name, room: body.room, exp });
  const secure = new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https' ? '; Secure' : '';
  return json({ identity, room: body.room }, 200, {
    'set-cookie': `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_SECONDS}${secure}`,
  });
}

/** POST /api/token: a token for the room and identity in the session cookie. */
async function token(request: Request, c: Config): Promise<Response> {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) {
    return json({ error: 'Send Content-Type: application/json' }, 415);
  }
  const session = await openSession(c.secret, readCookie(request, COOKIE));
  if (!session) return json({ error: 'Sign in first' }, 401);
  const options = { room: session.room, identity: session.identity, name: session.name, ttl: TOKEN_TTL, grants: GRANTS };
  try {
    const signed = c.mode === 'rest' ? await mintWithRest(c.secret, options) : await mintLocally(c.secret, options);
    return json({ token: signed, room: session.room, identity: session.identity });
  } catch (err) {
    if (err instanceof RestError || (err instanceof DOMException && err.name === 'TimeoutError')) {
      console.error(err.message);
      return json({ error: err.message }, 502);
    }
    throw err;
  }
}

/** The whole server as one function, so the tests can call it without a port. */
export function createHandler(c: Config, page: string): (request: Request) => Promise<Response> {
  const problem = configError(c);
  return async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/healthz') return new Response('ok', { headers: { 'content-type': 'text/plain' } });
    if (pathname === '/' && request.method === 'GET') {
      return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    if (!pathname.startsWith('/api/')) return json({ error: 'not found' }, 404);

    if (problem) return json({ error: problem }, 500);
    if (pathname === '/api/session' && request.method === 'POST') return await signIn(request, c);
    if (pathname === '/api/session' && request.method === 'DELETE') {
      return json({}, 200, { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0` });
    }
    if (pathname === '/api/token' && request.method === 'POST') return await token(request, c);
    return json({ error: 'not found' }, 404);
  };
}

if (import.meta.main) {
  const config: Config = {
    secret: Deno.env.get('PURPLEUME_API_SECRET') ?? '',
    passcode: Deno.env.get('ROOM_PASSCODE') ?? '',
    mode: Deno.env.get('TOKEN_MODE') || 'local',
  };
  // Started anyway, so /healthz answers; /api/* says what is missing.
  const problem = configError(config);
  if (problem) console.error(problem);
  const page = await Deno.readTextFile(new URL('./public/index.html', import.meta.url));
  Deno.serve({ port: Number(Deno.env.get('PORT') || 8080), hostname: '0.0.0.0' }, createHandler(config, page));
}

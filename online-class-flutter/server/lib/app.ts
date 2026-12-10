// The routes of the online class server, written against the web's Request
// and Response: the same code runs as a Vercel Function (api/index.ts) and as
// a Node.js server (server.ts, for Docker and Railway). The classes and who
// may speak are the ones of the online-class example; the session id travels
// in a header instead of a cookie, and raised hands go through the server.
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { ConfigError } from './errors.js';
import { bearer, clientIp, handle, json } from './http.js';
import { MemoryStore } from './memory-store.js';
import { cleanName } from './names.js';
import { RedisStore } from './redis-store.js';
import { TEACHER_IDENTITY, isClassCode, newClassCode, newRoomName, newStudentIdentity } from './store.js';
import type { Session, Store } from './store.js';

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

/** What the routes need from the REST API. Tests pass a fake. */
export type Rest = Pick<PurpleumeClient, 'participants' | 'rooms'>;

let memory: Store | undefined;
/** Classes and sessions: Upstash Redis when it is configured, else this process's memory. */
export function store(): Store {
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) return new RedisStore(new Redis({ url, token }));
  // Each request can run in a different instance on Vercel: classes kept in
  // memory would be found by almost nobody.
  if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  return (memory ??= new MemoryStore());
}

/**
 * Checks the teacher's passcode. This stands in for your sign-in: replace it
 * with your own accounts before real classes.
 */
function teacherPasscodeMatches(given: unknown): boolean {
  const expected = process.env.TEACHER_PASSCODE ?? '';
  if (expected.length < 8) throw new ConfigError('Set TEACHER_PASSCODE to at least 8 characters (see .env.example).');
  if (typeof given !== 'string') return false;
  // Compare digests in constant time, so the answer time says nothing about
  // how much of the passcode was right.
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * A connection token for the session's class. The room and the identity come
 * from the server; whether a student may publish comes from the store, where
 * only the teacher can change it.
 */
export async function mintFor(s: Store, session: Session, room: string): Promise<string> {
  const base = {
    room,
    identity: session.identity,
    ttl: 600, // seconds to join; people already in the class stay connected
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  };
  if (session.role === 'teacher') {
    return purpleume().token.mint({
      ...base,
      name: 'Teacher',
      // Written out: a token without grants allows everything. The Flutter
      // SDK publishes the camera and the microphone and sends no messages.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
  }
  const allowed = await s.isAllowed(session.code, session.identity);
  return purpleume().token.mint({
    ...base,
    name: session.name,
    grants: allowed
      ? { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false }
      : // Watches and listens. Publishing anything is refused.
        { publish: false, subscribe: true, sources: [], message: false },
  });
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await request.json();
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Runs a REST call; false when the student (or the room) is not there right now. */
async function ignoreAbsent(call: () => Promise<void>): Promise<boolean> {
  try {
    await call();
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.code === 'not_found') return false;
    throw err;
  }
}

/** Starts a session: a new random id the app keeps and sends as Bearer. */
async function startSession(s: Store, session: Session): Promise<string> {
  const id = randomUUID();
  await s.setSession(id, session);
  return id;
}

export async function app(request: Request, rest?: Rest): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } });

  return handle(async () => {
    const s = store();
    const api = () => rest ?? purpleume().client;
    const ip = clientIp(request);
    const sessionId = bearer(request);
    const session = /^[0-9a-f-]{36}$/.test(sessionId) ? await s.getSession(sessionId) : null;
    // `limit` per session (when there is one) and four times that per address.
    const limited = async (kind: string, limit: number, windowSeconds: number) => {
      let ok = true;
      if (session) ok = await s.hit(`${kind}:id:${sessionId}`, limit, windowSeconds);
      if (ok && ip) ok = await s.hit(`${kind}:ip:${ip}`, session ? limit * 4 : limit, windowSeconds);
      if (ok && !ip && !session) ok = await s.hit(`${kind}:anonymous`, limit, windowSeconds);
      return ok ? null : json({ error: 'too many requests, slow down' }, 429);
    };

    // GET /api/me: the session's class, and whether the student may speak.
    // A student's app asks every 2 seconds: that is how it learns the
    // teacher's decision.
    if (pathname === '/api/me' && request.method === 'GET') {
      if (!session) return json({ role: null });
      const slow = await limited('me', 60, 60);
      if (slow) return slow;
      if (!(await s.getClass(session.code))) return json({ role: null, ended: true });
      if (session.role === 'teacher') return json({ role: 'teacher', code: session.code });
      const allowed = await s.isAllowed(session.code, session.identity);
      const raised = (await s.hands(session.code)).includes(session.identity);
      return json({ role: 'student', code: session.code, allowed, raised });
    }
    // GET /api/hands: the students with a hand up. The teacher's app asks
    // every 2 seconds.
    if (pathname === '/api/hands' && request.method === 'GET') {
      if (session?.role !== 'teacher') return json({ error: 'teachers only' }, 403);
      const slow = await limited('hands', 60, 60);
      if (slow) return slow;
      return json({ hands: await s.hands(session.code) });
    }
    if (request.method !== 'POST') return json({ error: 'not found' }, 404);

    // POST /api/teacher { passcode }: the teacher starts a class. The server
    // makes the class code and the room name.
    if (pathname === '/api/teacher') {
      // Few tries per address, so the passcode cannot be guessed by trying.
      const slow = await limited('teacher', 10, 600);
      if (slow) return slow;
      if (!teacherPasscodeMatches((await readBody(request)).passcode)) return json({ error: 'wrong passcode' }, 401);
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = newClassCode();
        if (!(await s.createClass(code, { room: newRoomName() }))) continue;
        const id = await startSession(s, { role: 'teacher', code, identity: TEACHER_IDENTITY });
        return json({ session: id, code, identity: TEACHER_IDENTITY });
      }
      return json({ error: 'try again' }, 503);
    }

    // POST /api/join { code, name }: a student joins with the class code and
    // their name. The server makes the identity and looks up the room.
    if (pathname === '/api/join') {
      const slow = await limited('join', 20, 60);
      if (slow) return slow;
      const input = await readBody(request);
      const code = typeof input.code === 'string' ? input.code.trim().toUpperCase() : '';
      const name = cleanName(input.name);
      if (!name) return json({ error: 'enter your name' }, 400);
      if (!isClassCode(code) || !(await s.getClass(code))) return json({ error: 'no class with this code' }, 404);
      const identity = newStudentIdentity();
      await s.addStudent(code, identity);
      const id = await startSession(s, { role: 'student', code, identity, name });
      return json({ session: id, code, identity });
    }

    if (!session) return json({ error: 'not in a class' }, 401);

    // POST /api/token: a token for the session's class, with the grants the
    // store says. The app asks to join, to join again after the teacher
    // allowed or stopped them speaking, and for the SDK's getToken.
    if (pathname === '/api/token') {
      const slow = await limited('token', 30, 60);
      if (slow) return slow;
      const info = await s.getClass(session.code);
      if (!info) return json({ error: 'the class has ended' }, 410);
      return json({ token: await mintFor(s, session, info.room) });
    }

    // POST /api/hand { raised }: a student raises or lowers their hand.
    if (pathname === '/api/hand') {
      if (session.role !== 'student') return json({ error: 'students only' }, 403);
      const slow = await limited('hand', 20, 60);
      if (slow) return slow;
      await s.setHand(session.code, session.identity, (await readBody(request)).raised === true);
      return new Response(null, { status: 204 });
    }

    // POST /api/leave: a student leaves. To come back they join again.
    if (pathname === '/api/leave') {
      if (session.role === 'student') await s.setHand(session.code, session.identity, false);
      await s.deleteSession(sessionId);
      return new Response(null, { status: 204 });
    }

    if (session.role !== 'teacher') return json({ error: 'teachers only' }, 403);
    const info = await s.getClass(session.code);
    if (!info) return json({ error: 'the class has ended' }, 410);

    // POST /api/speak { identity, allowed }: the teacher lets a student speak,
    // or stops them. A token's grants are fixed for the connection it opens,
    // so the server records the decision; the student's app sees it on its
    // next /api/me and joins again with a new token.
    if (pathname === '/api/speak') {
      const slow = await limited('speak', 60, 60);
      if (slow) return slow;
      const input = await readBody(request);
      const identity: unknown = input.identity;
      const allowed = input.allowed === true;
      if (typeof identity !== 'string' || !(await s.isStudent(session.code, identity))) {
        return json({ error: 'no such student in this class' }, 404);
      }
      await s.setAllowed(session.code, identity, allowed);
      await s.setHand(session.code, identity, false);
      // Stopping does not wait for the student's app: from now on the room
      // forwards nothing this identity publishes. Allowing again lifts that
      // first. Only the server can lift a mute it set.
      await ignoreAbsent(() => api().participants.mute(info.room, identity, { muted: !allowed, sources: ['camera', 'microphone'] }));
      return json({ allowed });
    }

    // POST /api/end: the teacher ends the class. The code goes first, so that
    // nobody gets a new token; closing the room disconnects everyone.
    if (pathname === '/api/end') {
      await s.endClass(session.code);
      await ignoreAbsent(() => api().rooms.close(info.room));
      await s.deleteSession(sessionId);
      return new Response(null, { status: 204 });
    }

    return json({ error: 'not found' }, 404);
  });
}

// The routes of the remote assist server, written against the web's Request
// and Response: the same code runs as a Vercel Function (api/index.ts) and as
// a Node.js server (server.ts, for Docker and Railway).
//
// Technician: POST /api/tech/sign-in, POST /api/calls (Call expert)
// Expert:     POST /api/expert/sign-in, POST /api/calls/open (the open calls)
// Both:       POST /api/token, POST /api/calls/end
import { randomBytes } from 'node:crypto';

import { bearer, body, cleanName, handle, json, passcodeMatches } from './http.js';
import { assistToken, closeRoom, openCalls, ROOM_PREFIX } from './purpleume.js';
import { seal, unseal } from './seal.js';

type Person = { role: 'tech' | 'expert'; identity: string; name: string };
type Call = { room: string; job: string };

const SESSION_SECONDS = 12 * 3600;
/** A call is good for a working day. */
const CALL_SECONDS = 12 * 3600;

const personOf = (request: Request) => unseal<Person>('session', bearer(request));
const callOf = (value: unknown) => unseal<Call>('call', value);
const hex = () => randomBytes(6).toString('hex');

/** A work order: trimmed, without control characters, at most 80 characters. */
export function cleanJob(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 80);
}

export async function app(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } });
  if (request.method !== 'POST') return json({ error: 'not found' }, 404);

  return handle(async () => {
    const data = await body(request);

    // Technicians sign in in the app, experts on the console, each with a
    // name and their passcode: a stand-in for your sign-in.
    const signIn = pathname.match(/^\/api\/(tech|expert)\/sign-in$/);
    if (signIn) {
      const role = signIn[1] as Person['role'];
      if (!passcodeMatches(role === 'tech' ? 'TECH_PASSCODE' : 'EXPERT_PASSCODE', data.passcode)) return json({ error: 'wrong passcode' }, 403);
      const name = cleanName(data.name);
      if (!name) return json({ error: 'enter your name' }, 400);
      const person: Person = { role, identity: `${role}-${hex()}`, name };
      return json({ session: seal('session', person, SESSION_SECONDS) });
    }

    const person = personOf(request);
    if (!person) return json({ error: 'sign in first' }, 401);

    // Call expert: a room for this job. In your application, check that the
    // technician is assigned to the work order and use its id.
    if (pathname === '/api/calls') {
      if (person.role !== 'tech') return json({ error: 'technicians start calls' }, 403);
      const job = cleanJob(data.job);
      if (!job) return json({ error: 'enter the work order' }, 400);
      return json({ call: seal<Call>('call', { room: `${ROOM_PREFIX}${hex()}`, job }, CALL_SECONDS), job });
    }

    // The expert's list: calls with a technician in them now. Each comes
    // with a sealed call the console sends back for its token.
    if (pathname === '/api/calls/open') {
      if (person.role !== 'expert') return json({ error: 'for experts' }, 403);
      const calls = await openCalls();
      return json({ calls: calls.map((c) => ({ ...c, call: seal<Call>('call', { room: c.room, job: c.job }, CALL_SECONDS) })) });
    }

    const call = callOf(data.call);
    if (!call) return json({ error: 'this call is not valid any more' }, 404);

    // A token for the call. Asked again on every reconnect.
    if (pathname === '/api/token') return json({ token: assistToken(call.room, person.role, person, call.job) });

    // Either side ends the call: the room closes for both.
    if (pathname === '/api/calls/end') {
      await closeRoom(call.room);
      return json({ ok: true });
    }

    return json({ error: 'not found' }, 404);
  });
}

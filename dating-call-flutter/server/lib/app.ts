// The routes of the dating call server, written against the web's Request
// and Response: the same code runs as a Vercel Function (api/index.ts) and as
// a Node.js server (server.ts, for Docker and Railway). The calls, the
// reports and the webhook are the ones of the dating-call example, with a
// signed session in a header instead of a cookie.
import { AccessToken, ApiError, PurpleumeClient, verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { WebhookEvent } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { ConfigError } from './errors.js';
import { bearer, clientIp, handle, json } from './http.js';
import { MemoryStore } from './memory-store.js';
import { RedisStore } from './redis-store.js';
import { seal, unseal } from './session.js';
import { peerOf } from './store.js';
import type { Call, EndReason, Store } from './store.js';
import { areMatched, findUser, matchesOf } from './users.js';
import type { User } from './users.js';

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
/** The calls: Upstash Redis when it is configured, else this process's memory. */
export function store(): Store {
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) return new RedisStore(new Redis({ url, token }));
  // Each request can run in a different instance on Vercel: calls kept in
  // memory would not reach the other person.
  if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  return (memory ??= new MemoryStore());
}

/** How long the two cannot call each other after a report. Your app may unmatch them for good. */
const BLOCK_SECONDS = 30 * 24 * 3600;

/** A connection token for one call: the room and the identity come from the server. */
export function mint(room: string, user: User): string {
  return purpleume().token.mint({
    room,
    identity: user.id,
    name: user.name,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything. The Flutter SDK
    // publishes the camera and the microphone and sends no messages.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  });
}

/** What the app needs to know about a call, from one user's side. */
export type CallView = {
  id: string;
  state: Call['state'];
  reason: EndReason | null;
  direction: 'outgoing' | 'incoming';
  peer: { id: string; name: string };
  /** The user ended it themselves. */
  endedByMe: boolean;
};

export function view(call: Call | null, me: User): CallView | null {
  if (!call) return null;
  const peerId = peerOf(call, me.id);
  if (!peerId) return null;
  return {
    id: call.id,
    state: call.state,
    reason: call.reason ?? null,
    direction: call.caller === me.id ? 'outgoing' : 'incoming',
    peer: { id: peerId, name: findUser(peerId)?.name ?? peerId },
    endedByMe: call.endedBy === me.id,
  };
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await request.json();
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** `{ "id": "call-..." }` from the body, or null. */
function callIdOf(b: Record<string, unknown>): string | null {
  return typeof b.id === 'string' && /^call-[0-9a-f-]{36}$/.test(b.id) ? b.id : null;
}

/** not_found: they had already left, or the room had already ended. */
async function ignoreNotFound(request: Promise<void>): Promise<void> {
  try {
    await request;
  } catch (err) {
    if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
  }
}

export async function app(request: Request, rest?: Rest): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } });

  return handle(async () => {
    const s = store();
    const api = () => rest ?? purpleume().client;
    if (pathname === '/api/webhooks/purpleume' && request.method === 'POST') return webhook(request, s, api);

    // POST /api/sign-in { "user": "alex" }: a stand-in for your sign-in. Anyone
    // can be anyone here; the session the app keeps is signed, so it cannot
    // be changed into someone else afterwards.
    if (pathname === '/api/sign-in' && request.method === 'POST') {
      const user = findUser(String((await readBody(request)).user ?? ''));
      if (!user) return json({ error: 'no such user' }, 404);
      return json({ session: seal({ id: user.id }), user, matches: matchesOf(user.id) });
    }

    const session = unseal<{ id: string }>(bearer(request));
    const me = session && findUser(session.id);
    if (!me) return json({ error: 'not signed in' }, 401);

    const limited = async (kind: string, limit: number, windowSeconds: number) => {
      const ip = clientIp(request);
      const ok = (await s.hit(`${kind}:id:${me.id}`, limit, windowSeconds)) && (!ip || (await s.hit(`${kind}:ip:${ip}`, limit * 4, windowSeconds)));
      return ok ? null : json({ error: 'too many requests, slow down' }, 429);
    };

    // GET /api/call: the user's latest call. The app asks once a second
    // while it is open, which is also how the server knows the user is still
    // there and how a call rings on the other side.
    if (pathname === '/api/call' && request.method === 'GET') {
      return (await limited('poll', 150, 60)) ?? json({ call: view(await s.poll(me.id), me) });
    }
    if (request.method !== 'POST') return json({ error: 'not found' }, 404);
    const b = await readBody(request);

    // POST /api/call { "to": "sam" }: calls someone the user is matched with.
    // The server makes a new room for the call; the app never picks one.
    if (pathname === '/api/call') {
      const slow = await limited('call', 10, 60);
      if (slow) return slow;
      const to = typeof b.to === 'string' ? b.to : '';
      // Your matching decides who may call whom.
      if (!areMatched(me.id, to)) return json({ error: 'you can only call your matches' }, 403);
      const result = await s.start(me.id, to);
      if (!result.ok) return json({ error: result.reason }, 409);
      return json({ call: view(result.call, me) });
    }

    const id = callIdOf(b);
    if (!id) return json({ error: 'no such call' }, 404);

    // POST /api/call/accept { "id" }: the person called answers. Only they
    // can, and only while it rings.
    if (pathname === '/api/call/accept') {
      const call = await s.accept(id, me.id);
      if (!call) return json({ error: 'the call is no longer ringing' }, 409);
      return json({ call: view(call, me) });
    }

    const call = await s.get(id);
    const peer = call && peerOf(call, me.id);
    if (!call || !peer) return json({ error: 'no such call' }, 404);

    // POST /api/call/end { "id" }: cancel (the caller, while it rings),
    // decline (the person called, while it rings) or hang up.
    if (pathname === '/api/call/end') {
      if (call.state === 'ended') return json({ call: view(call, me) });
      const reason = call.state === 'active' ? 'hung_up' : call.caller === me.id ? 'canceled' : 'declined';
      return json({ call: view(await s.end(id, reason, me.id), me) });
    }

    // POST /api/token { "id" }: a connection token for the room of a call.
    // Only the two people in the call get one, and only once it has been
    // answered. The SDK asks again (getToken) when it has to reconnect.
    if (pathname === '/api/token') {
      const slow = await limited('token', 30, 60);
      if (slow) return slow;
      if (call.state !== 'active') return json({ error: `the call is ${call.state}` }, 409);
      return json({ token: mint(call.id, me) });
    }

    // POST /api/report { "id" }: the user reports the person they are (or
    // just were) in a call with. The server takes that person from the call,
    // so nobody can report someone they did not talk to.
    if (pathname === '/api/report') {
      const slow = await limited('report', 5, 600);
      if (slow) return slow;
      // The two cannot call each other any more. This comes first, so that it
      // holds even if the request below fails.
      await s.block(me.id, peer, BLOCK_SECONDS);
      try {
        // Out of the room now, and kept out of it until their token expires.
        await ignoreNotFound(api().participants.remove(call.id, peer, { ban: true }));
      } finally {
        // After the removal, so that their app hears "removed" from the room
        // before it hears "ended" from the server.
        await s.end(call.id, 'reported', me.id);
      }
      // A real service keeps reports in a database and reviews them. Here
      // they go to the log.
      console.log(JSON.stringify({ event: 'report', call: call.id, reporter: me.id, reported: peer }));
      return new Response(null, { status: 204 });
    }

    return json({ error: 'not found' }, 404);
  });
}

// POST /api/webhooks/purpleume: events from purpleUMe. Optional: without it
// flagged video is still blurred or hidden by purpleUMe, and people can still
// report each other.
async function webhook(request: Request, s: Store, api: () => Rest): Promise<Response> {
  const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
  if (!secret) {
    console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
    return new Response(null, { status: 500 });
  }
  let event: WebhookEvent;
  try {
    // The signature covers the exact text, so do not use request.json().
    event = verifyWebhookRequest(await request.text(), request.headers, secret);
  } catch (err) {
    if (err instanceof WebhookSignatureError) return new Response(null, { status: 400 });
    throw err;
  }
  // A delivery can arrive more than once, with the same event id.
  if (!(await s.once(event.id, 24 * 3600))) return new Response(null, { status: 204 });
  try {
    if (event.type === 'moderation.flagged') {
      const room = event.data.room.name;
      const identity = event.data.participant.identity;
      const call = room ? await s.get(room) : null;
      if (call && identity) {
        // This example's rule: flagged video ends the call. The flagged
        // person is removed and cannot come back into the room; then the room
        // is closed for the other person. Change it to suit your service.
        try {
          await ignoreNotFound(api().participants.remove(call.id, identity, { ban: true }));
          await ignoreNotFound(api().rooms.close(call.id));
        } finally {
          await s.end(call.id, 'moderation', null);
        }
        console.log(JSON.stringify({ event: event.type, call: call.id, identity, category: event.data.category, action: event.data.action }));
      }
    } else if (event.type === 'moderation.paused' || event.type === 'moderation.resumed') {
      // The account's moderation stopped (the Free plan's monthly limit, or a
      // sign-up under review) or runs again. Meanwhile video is not checked:
      // see "Before you go live" in the README.
      console.log(JSON.stringify({ event: event.type, call: event.data.room?.name ?? null, reason: event.data.reason }));
    }
    // Other event types (and types added later) are accepted and ignored.
  } catch (err) {
    // Answering 500 makes purpleUMe deliver it again: let that one through.
    await s.forget(event.id);
    throw err;
  }
  return new Response(null, { status: 204 });
}

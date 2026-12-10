// The routes of the random chat server, written against the web's Request
// and Response: the same code runs as a Vercel Function (api/index.ts) and as
// a Node.js server (server.ts, for Docker and Railway). The matching, the
// reports and the webhook are the ones of the random-chat example, with a
// visitor key in a header instead of a cookie.
import { createHmac, randomUUID } from 'node:crypto';

import { AccessToken, ApiError, PurpleumeClient, verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { WebhookEvent } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { ConfigError } from './errors.js';
import { bearer, clientIp, handle, json } from './http.js';
import { MemoryStore } from './memory-store.js';
import { RedisStore } from './redis-store.js';
import { BAN_SECONDS } from './rules.js';
import type { Store } from './store.js';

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
export type Rest = Pick<PurpleumeClient, 'participants'>;

let memory: Store | undefined;
/** The queue: Upstash Redis when it is configured, else this process's memory. */
export function store(): Store {
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) return new RedisStore(new Redis({ url, token }));
  // Each request can run in a different instance on Vercel: a queue in
  // memory would pair almost nobody.
  if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  return (memory ??= new MemoryStore());
}

const KEY = /^u-[0-9a-f-]{36}$/;

/**
 * The visitor's identity in the room, from the key the app keeps. It is an
 * HMAC of the key, not the key itself: the other person sees the identity,
 * and with the key they could act as this visitor (leave their match, report
 * as them).
 */
export function identityOf(key: string): string {
  const mac = createHmac('sha256', apiSecret()).update(`random-chat-jetpack-compose identity\n${key}`).digest('hex');
  return `v-${mac.slice(0, 32)}`;
}

/** The identity behind `Authorization: Bearer <key>`, or null. */
function visitor(request: Request): string | null {
  const key = bearer(request);
  return KEY.test(key) ? identityOf(key) : null;
}

/** A 429 when the visitor or their address is over the limit for this kind of request. */
async function limited(s: Store, request: Request, id: string, kind: string, limit: number, windowSeconds: number): Promise<Response | null> {
  const ip = clientIp(request);
  const ok = (await s.hit(`${kind}:id:${id}`, limit, windowSeconds)) && (!ip || (await s.hit(`${kind}:ip:${ip}`, limit * 4, windowSeconds)));
  return ok ? null : json({ error: 'too many requests, slow down' }, 429);
}

/** A connection token for one match: the room and the identity come from the server. */
export function mint(room: string, identity: string): string {
  return purpleume().token.mint({
    room,
    identity,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything. The app
    // publishes the camera and the microphone, and sends text messages on
    // the topic "chat" to the other person.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true },
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  });
}

/** not_found: they had already left. */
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
  if (request.method !== 'POST') return json({ error: 'not found' }, 404);

  return handle(async () => {
    const s = store();
    const api = () => rest ?? purpleume().client;

    if (pathname === '/api/webhooks/purpleume') return webhook(request, s, api);

    // POST /api/visitor: a random key for a new visitor, which the app keeps
    // and sends as `Authorization: Bearer <key>`. Visitors are anonymous here,
    // so this is all the server knows about them.
    if (pathname === '/api/visitor') {
      const ip = clientIp(request);
      if (ip && !(await s.hit(`visitor:ip:${ip}`, 30, 600))) return json({ error: 'too many requests, slow down' }, 429);
      return json({ key: `u-${randomUUID()}` });
    }

    const id = visitor(request);
    if (!id) return json({ error: 'no visitor key' }, 401);

    // POST /api/match: pairs the visitor with someone, or keeps them waiting.
    // The app asks about once a second while it waits. When a match is made,
    // the answer carries a token for the new room; the app never picks it.
    if (pathname === '/api/match') {
      const slow = await limited(s, request, id, 'match', 90, 60);
      if (slow) return slow;
      const result = await s.match(id, clientIp(request));
      if (result.status === 'banned') return json({ status: 'banned' }, 403);
      if (result.status === 'waiting') return json({ status: 'waiting' });
      return json({ status: 'matched', token: mint(result.room, id) });
    }

    // POST /api/token: a new token for the room of the current match, for the
    // SDK's getToken when it reconnects after the first token's 10 minutes.
    if (pathname === '/api/token') {
      const slow = await limited(s, request, id, 'token', 30, 60);
      if (slow) return slow;
      const call = await s.call(id);
      if (!call) return json({ error: 'no match' }, 404);
      return json({ token: mint(call.room, id) });
    }

    // POST /api/leave: out of the queue and out of the current match, before
    // looking for the next person or stopping.
    if (pathname === '/api/leave') {
      await s.leave(id);
      return new Response(null, { status: 204 });
    }

    // POST /api/report: the visitor reports the person they are talking to.
    // The server knows who that is from the match, so the app sends nothing:
    // it cannot report someone it was not paired with.
    if (pathname === '/api/report') {
      const slow = await limited(s, request, id, 'report', 5, 600);
      if (slow) return slow;
      const call = await s.call(id);
      if (!call) return json({ error: 'no match' }, 404);
      // Out of matching for a day, with their IP address when it is known.
      // This comes first, so that they stay out even if the request below fails.
      await s.ban(call.peer, call.peerIp, BAN_SECONDS);
      // Out of the room now, and kept out of it until their token expires.
      await ignoreNotFound(api().participants.remove(call.room, call.peer, { ban: true }));
      // A real service keeps reports in a database and reviews them. Here
      // they go to the log.
      console.log(JSON.stringify({ event: 'report', room: call.room, reporter: id, reported: call.peer }));
      return new Response(null, { status: 204 });
    }

    return json({ error: 'not found' }, 404);
  });
}

// POST /api/webhooks/purpleume: events from purpleUMe. Optional: without it
// flagged video is still blurred or blocked by purpleUMe, and people can
// still report each other.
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
  // A delivery can arrive twice. Removing and banning twice does no harm, so
  // this handler does not keep track of event.id.
  if (event.type === 'moderation.flagged') {
    const room = event.data.room.name;
    const identity = event.data.participant.identity;
    if (room && identity) {
      // This example's rule: whoever is flagged leaves the call and is kept
      // out of matching for a day. Change it to suit your service.
      const call = await s.call(identity);
      await s.ban(identity, call?.ip ?? '', BAN_SECONDS);
      await ignoreNotFound(api().participants.remove(room, identity, { ban: true }));
      console.log(JSON.stringify({ event: event.type, room, identity, category: event.data.category, action: event.data.action }));
    }
  } else if (event.type === 'moderation.paused' || event.type === 'moderation.resumed') {
    // The account's moderation stopped (the Free plan's monthly limit, or a
    // sign-up under review) or runs again. Meanwhile video is not checked:
    // see "Before you go live" in the README.
    console.log(JSON.stringify({ event: event.type, room: event.data.room?.name ?? null, reason: event.data.reason }));
  }
  // Other event types (and types added later) are accepted and ignored.
  return new Response(null, { status: 204 });
}

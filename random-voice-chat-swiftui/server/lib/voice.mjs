// Who the caller is, the store, and the voice-only token.
import { createHmac, randomUUID } from 'node:crypto';
import { Redis } from '@upstash/redis';

import { ConfigError, bearer, clientIp, json } from './http.mjs';
import { MemoryStore } from './memory-store.mjs';
import { nicknameOf } from './nickname.mjs';
import { accessToken, apiSecret } from './purpleume.mjs';
import { RedisStore } from './redis-store.mjs';

let current;

export function store() {
  if (current) return current;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) current = new RedisStore(new Redis({ url, token }));
  // Each request can run in a different instance on Vercel: a queue in
  // memory would pair almost nobody.
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else current = new MemoryStore();
  return current;
}

/** For the tests. */
export function setStore(s) {
  current = s;
}

const DEVICE = /^d-[0-9a-f-]{36}$/;

/**
 * The caller, from an anonymous device id the app keeps on the phone and
 * sends as `Authorization: Bearer d-<uuid>`. Bans are keyed on it, not on the
 * nickname, which changes with every call. With `create`, a caller without
 * one gets a new id in `device`: the app stores it and sends it from then on.
 *
 * The identity in the room is an HMAC of the device id, not the id itself:
 * the other person sees the identity, and the device id would let them act
 * as this caller.
 */
export function visitor(request, create) {
  const given = bearer(request);
  if (DEVICE.test(given)) return { id: identityOf(given) };
  if (!create) return null;
  const device = `d-${randomUUID()}`;
  return { id: identityOf(device), device };
}

/** The identity shown in the room for a device id. */
export function identityOf(deviceId) {
  const mac = createHmac('sha256', apiSecret()).update(`random-voice-chat-swiftui identity\n${deviceId}`).digest('hex');
  return `v-${mac.slice(0, 32)}`;
}

/** Answers 429 when the caller is over the limit for this kind of request. */
export async function limited(request, id, kind, limit, windowSeconds) {
  const ip = clientIp(request);
  const ok = (await store().hit(`${kind}:id:${id}`, limit, windowSeconds)) && (!ip || (await store().hit(`${kind}:ip:${ip}`, limit * 4, windowSeconds)));
  return ok ? null : json({ error: 'too many requests, slow down' }, 429);
}

/** A voice-only token for one match: the room and the identity come from the server. */
export function mint(room, identity) {
  const { name, colour } = nicknameOf(identity, room);
  const token = accessToken().mint({
    room,
    identity,
    // The only thing the other person learns about you.
    name,
    metadata: JSON.stringify({ colour }),
    ttl: 600, // seconds to join; people already in the call stay connected
    // An audio room: the server refuses video, whatever an app tries, and
    // the minutes are priced as audio.
    maxResolution: 'audio',
    // Written out: a token without grants allows everything. This app sends
    // no room messages.
    grants: { publish: true, subscribe: true, sources: ['microphone'], message: false },
  });
  return { token, nickname: name, colour };
}

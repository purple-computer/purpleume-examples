// The settings, the REST client and the store, read from $app/env/private:
// server code only. A missing setting is an error that says what to set.
import { error } from '@sveltejs/kit';
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';
import {
  CURRENCY,
  HOST_PASSCODE,
  KV_REST_API_TOKEN,
  KV_REST_API_URL,
  PURPLEUME_API_SECRET,
  SHOW_ROOM,
  UPSTASH_REDIS_REST_TOKEN,
  UPSTASH_REDIS_REST_URL,
} from '$app/env/private';

import { MemoryKv, RedisKv, type Kv } from './kv.ts';
import type { Rest, Show } from './show.ts';

export function apiSecret(): string {
  if (!PURPLEUME_API_SECRET) error(500, 'Set PURPLEUME_API_SECRET (see .env.example).');
  return PURPLEUME_API_SECRET;
}

/** The host passcode, or "" (nobody can host) when it is missing or shorter than 12 characters. */
export function hostPasscode(): string {
  if (!HOST_PASSCODE || HOST_PASSCODE.length < 12) {
    console.error('Set HOST_PASSCODE to at least 12 characters (see .env.example).');
    return '';
  }
  return HOST_PASSCODE;
}

let signer: { secret: string; tokens: AccessToken } | undefined;
/** Signs tokens locally, with a key derived from the secret: no request to purpleUMe. */
export function accessToken(): AccessToken {
  const secret = apiSecret();
  if (signer?.secret !== secret) signer = { secret, tokens: new AccessToken({ apiSecret: secret }) };
  return signer.tokens;
}

let client: { secret: string; rest: Rest } | undefined;
/** The REST API: sending the product card to the room. */
export function purpleume(): Rest {
  const secret = apiSecret();
  if (client?.secret !== secret) client = { secret, rest: new PurpleumeClient({ apiSecret: secret }) };
  return client.rest;
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { liveCommerceKv?: Kv };

export function store(): Kv {
  if (g.liveCommerceKv) return g.liveCommerceKv;
  const url = UPSTASH_REDIS_REST_URL ?? KV_REST_API_URL;
  const token = UPSTASH_REDIS_REST_TOKEN ?? KV_REST_API_TOKEN;
  if (url && token) {
    g.liveCommerceKv = new RedisKv(new Redis({ url, token }), 'live-commerce:');
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: stock kept in
    // memory would be counted separately in each.
    error(500, 'Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.liveCommerceKv = new MemoryKv();
  }
  return g.liveCommerceKv;
}

/** The show: its room, its store, the REST client and the currency. */
export function show(): Show {
  return { store: store(), rest: purpleume(), room: SHOW_ROOM, currency: CURRENCY };
}

export const showRoom = () => SHOW_ROOM;

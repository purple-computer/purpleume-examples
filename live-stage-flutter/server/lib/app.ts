// The routes of the live stage server, written against the web's Request and
// Response: the same code runs as a Vercel Function (api/index.ts) and as a
// Node.js server (server.ts, for Docker and Railway). The stage and its rules
// are the ones of the live-stage example, with a viewer key and a host
// session in a header instead of cookies.
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { ConfigError } from './errors.js';
import { bearer, clientIp, handle, json } from './http.js';
import { MemoryStore } from './memory-store.js';
import { RedisStore } from './redis-store.js';
import { seal, unseal } from './session.js';
import { newStageIdentity } from './store.js';
import type { Store, Viewer } from './store.js';

/** The one room of this server. STAGE_ROOM names it; one stage per server. */
export function room(): string {
  const name = process.env.STAGE_ROOM || 'live-stage';
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) throw new ConfigError('STAGE_ROOM: letters, digits, - and _, up to 64.');
  return name;
}
/** The host's identity. */
export const HOST_IDENTITY = 'host';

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
/** The stage: Upstash Redis when it is configured, else this process's memory. */
export function store(): Store {
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  // Names are text that viewers type: keep them as strings.
  if (url && token) return new RedisStore(new Redis({ url, token, automaticDeserialization: false }));
  // Each request can run in a different instance on Vercel: a stage in
  // memory would forget raised hands between two requests.
  if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  return (memory ??= new MemoryStore());
}

function hostPasscode(): string {
  const passcode = process.env.HOST_PASSCODE ?? '';
  // The sign-in is public: a short passcode could be guessed.
  if (passcode.length < 12) throw new ConfigError('Set HOST_PASSCODE to at least 12 characters (see .env.example).');
  return passcode;
}

/** Compares digests, so the time taken says nothing about the passcode. */
function same(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/** A display name as typed by a viewer: one line, at most 40 characters. */
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return [...value.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim()].slice(0, 40).join('').trim();
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await request.json();
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * A viewer's token, decided by the server from what the store says: a
 * view-only token in the audience, a token that can publish on stage.
 */
export function viewerToken(v: Viewer): string {
  const name = v.name || 'Guest';
  if (v.state === 'stage') {
    return purpleume().token.mint({
      room: room(),
      identity: v.stageIdentity,
      name,
      ttl: 600, // seconds to join; people already in the room stay connected
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
      // Moderate this guest's video, whatever the project's default is.
      moderation: true,
    });
  }
  return purpleume().token.mint({
    room: room(),
    identity: v.id,
    name,
    ttl: 600,
    // Watch only: no track of any source can be published.
    grants: { publish: false, subscribe: true, sources: [], message: false },
  });
}

/** The host's token: camera and microphone, moderated. */
export function hostToken(): string {
  return purpleume().token.mint({
    room: room(),
    identity: HOST_IDENTITY,
    name: 'Host',
    ttl: 600,
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    moderation: true,
  });
}

const VIEWER_KEY = /^v-[0-9a-f-]{36}$/;

/**
 * Sends a guest back to the audience: the store first, so that the token the
 * app asks for next is a view-only one, then out of the room. With
 * `ban: true` the stage identity cannot join again until its tokens expire,
 * so a stage token the app still holds is of no use.
 */
async function sendToAudience(s: Store, rest: Rest, viewerId: string): Promise<boolean> {
  const identity = await s.sendBack(viewerId);
  if (!identity) return false;
  try {
    await rest.participants.remove(room(), identity, { ban: true });
  } catch (err) {
    // not_found: they had already left the room, or never joined it.
    if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
  }
  return true;
}

export async function app(request: Request, rest?: Rest): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } });
  if (request.method !== 'POST') return json({ error: 'not found' }, 404);

  return handle(async () => {
    const s = store();
    const api = () => rest ?? purpleume().client;
    const ip = clientIp(request);
    // Viewers behind one network share an address, so the per-address limit
    // is higher than the per-viewer one.
    const limited = async (id: string, kind: string, limit: number, windowSeconds: number) => {
      const ok = (await s.hit(`${kind}:id:${id}`, limit, windowSeconds)) && (!ip || (await s.hit(`${kind}:ip:${ip}`, limit * 20, windowSeconds)));
      return ok ? null : json({ error: 'too many requests, slow down' }, 429);
    };

    if (pathname.startsWith('/api/host/')) {
      // POST /api/host/sign-in { passcode }: a stand-in for your own sign-in.
      // The answer is a signed session the app sends back as Bearer.
      if (pathname === '/api/host/sign-in') {
        if (ip && !(await s.hit(`signin:ip:${ip}`, 10, 600))) return json({ error: 'too many tries, wait a few minutes' }, 429);
        const passcode = (await readBody(request)).passcode;
        if (typeof passcode !== 'string' || !same(passcode, hostPasscode())) return json({ error: 'wrong passcode' }, 403);
        return json({ session: seal({ role: 'host' }) });
      }
      if (unseal<{ role: string }>(bearer(request))?.role !== 'host') return json({ error: 'sign in as the host' }, 401);

      // POST /api/host/token: the host's token, to go live with the camera.
      if (pathname === '/api/host/token') return (await limited('host', 'host-token', 30, 60)) ?? json({ token: hostToken() });

      // POST /api/host/stage: raised hands and the guests on stage. The
      // host's app asks every 2 seconds.
      if (pathname === '/api/host/stage') {
        const slow = await limited('host', 'host-stage', 120, 60);
        if (slow) return slow;
        const { hands, stage } = await s.list();
        const show = ({ id, name, stageIdentity }: Viewer) => ({ id, name, identity: stageIdentity || undefined });
        return json({ hands: hands.map(show), stage: stage.map(show) });
      }

      const viewer = (await readBody(request)).viewer;
      if (typeof viewer !== 'string' || !VIEWER_KEY.test(viewer)) return json({ error: 'viewer is required' }, 400);
      const slow = await limited('host', 'host-change', 60, 60);
      if (slow) return slow;

      // POST /api/host/bring { viewer }: brings a viewer whose hand is up on
      // stage. Their app notices within 2 seconds, asks /api/token for a token
      // that can publish, and joins again with it.
      if (pathname === '/api/host/bring') {
        const result = await s.bring(viewer, newStageIdentity(viewer));
        if (result.status === 'full') return json({ error: 'the stage is full' }, 409);
        if (result.status === 'not_raised') return json({ error: 'that hand is no longer up' }, 409);
        return new Response(null, { status: 204 });
      }
      // POST /api/host/send-back { viewer }: back to the audience.
      if (pathname === '/api/host/send-back') {
        await sendToAudience(s, api(), viewer);
        return new Response(null, { status: 204 });
      }
      return json({ error: 'not found' }, 404);
    }

    // POST /api/join { name }: a viewer starts watching. A new viewer gets a
    // random key, which the app keeps and sends as Bearer from then on. The
    // answer carries a token; the server decides the room, the identity and
    // what the token allows.
    if (pathname === '/api/join') {
      const given = bearer(request);
      const id = VIEWER_KEY.test(given) ? given : `v-${randomUUID()}`;
      const slow = await limited(id, 'join', 20, 60);
      if (slow) return slow;
      const viewer = await s.touch(id, cleanName((await readBody(request)).name));
      return json({ key: id, state: viewer.state, token: viewerToken(viewer) });
    }

    const id = bearer(request);
    if (!VIEWER_KEY.test(id)) return json({ error: 'join first' }, 401);

    // POST /api/me: where the viewer is now (audience, raised or stage). The
    // app asks every 2 seconds while the hand is up or the viewer is on
    // stage, which also tells the server that the app is still open.
    if (pathname === '/api/me') {
      return (await limited(id, 'me', 60, 60)) ?? json({ state: (await s.touch(id)).state });
    }
    // POST /api/hand { raised }: raises or lowers the viewer's hand.
    if (pathname === '/api/hand') {
      const slow = await limited(id, 'hand', 20, 60);
      if (slow) return slow;
      return json({ state: (await s.setHand(id, (await readBody(request)).raised === true)).state });
    }
    // POST /api/token: a token for what the viewer is now. The app asks when
    // it moves between the audience and the stage, and the SDK asks
    // (getToken) when it reconnects.
    if (pathname === '/api/token') {
      const slow = await limited(id, 'token', 30, 60);
      if (slow) return slow;
      const viewer = await s.touch(id);
      return json({ state: viewer.state, token: viewerToken(viewer) });
    }
    // POST /api/leave-stage: a guest steps off the stage by themselves.
    if (pathname === '/api/leave-stage') {
      const slow = await limited(id, 'leave', 10, 60);
      if (slow) return slow;
      await sendToAudience(s, api(), id);
      return new Response(null, { status: 204 });
    }
    return json({ error: 'not found' }, 404);
  });
}

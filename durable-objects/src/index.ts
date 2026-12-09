// The Worker in front of the matching queue. The page in public/ is a static
// asset; these routes run here:
//   POST /api/visitor        a signed cookie with an identity for this browser
//   GET  /api/match          WebSocket to the MatchQueue Durable Object
//   POST /api/token          a fresh token for the room you were paired into
//   POST /api/report         the other person leaves the call and the queue
//   POST /webhooks/purpleume moderation.flagged does the same to the flagged person
//   GET  /healthz
import { SignatureError, verifyWebhook } from './verify';
import { openVisitor, sealVisitor } from './visitor';

export { MatchQueue } from './match-queue';

export interface Env {
  ASSETS: Fetcher;
  MATCH_QUEUE: DurableObjectNamespace<import('./match-queue').MatchQueue>;
  /** API key secret (pum_sk_...): `wrangler secret put PURPLEUME_API_SECRET`. */
  PURPLEUME_API_SECRET: string;
  /** The start of every room name, in wrangler.jsonc: "chat". */
  ROOM_PREFIX?: string;
  /** Optional: the webhook endpoint's signing secret (whsec_...). */
  PURPLEUME_WEBHOOK_SECRET?: string;
}

const COOKIE = 'visitor';
// Room names are <ROOM_PREFIX>-<UUID>, made by the Durable Object.
const ROOM_RE = /^[A-Za-z0-9_.:-]{1,80}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

function cookie(request: Request): string | undefined {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return undefined;
}

// One queue for the world: every request reaches the same object.
const queue = (env: Env) => env.MATCH_QUEUE.get(env.MATCH_QUEUE.idFromName('world'));

async function roomFrom(request: Request): Promise<string | null> {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return null;
  const body = (await request.json().catch(() => null)) as { room?: unknown } | null;
  return typeof body?.room === 'string' && ROOM_RE.test(body.room) ? body.room : null;
}

async function webhook(request: Request, env: Env): Promise<Response> {
  if (!env.PURPLEUME_WEBHOOK_SECRET) return new Response('Set PURPLEUME_WEBHOOK_SECRET', { status: 500 });
  let event;
  try {
    // The signature covers the exact bytes: read them before parsing.
    event = await verifyWebhook(await request.arrayBuffer(), request.headers.get('purpleume-signature'), env.PURPLEUME_WEBHOOK_SECRET);
  } catch (err) {
    if (err instanceof SignatureError || err instanceof SyntaxError) return new Response('invalid signature', { status: 400 });
    throw err;
  }
  // Banning twice does no harm, so a repeated delivery needs no bookkeeping.
  if (event.type === 'moderation.flagged') {
    const room = event.data.room?.name;
    const identity = event.data.participant?.identity;
    if (typeof room === 'string' && typeof identity === 'string' && room && identity) {
      await queue(env).flagged(identity, room);
      console.log(JSON.stringify({ event: event.type, room, identity, category: event.data.category, action: event.data.action }));
    }
  }
  // Other types, and types added later, are accepted and ignored.
  return new Response(null, { status: 204 });
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname === '/healthz') return new Response('ok');
    if (pathname === '/webhooks/purpleume' && request.method === 'POST') return webhook(request, env);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (!env.PURPLEUME_API_SECRET?.startsWith('pum_sk_')) return json({ error: 'Set PURPLEUME_API_SECRET' }, 500);

    if (pathname === '/api/visitor' && request.method === 'POST') {
      const existing = await openVisitor(env.PURPLEUME_API_SECRET, cookie(request));
      if (existing) return json({ ok: true });
      const sealed = await sealVisitor(env.PURPLEUME_API_SECRET, `v-${crypto.randomUUID()}`);
      const secure = url.protocol === 'https:' ? '; Secure' : '';
      return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=${sealed}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${secure}` });
    }

    // Everything below needs the cookie: the identity comes from it, never from the page.
    const identity = await openVisitor(env.PURPLEUME_API_SECRET, cookie(request));
    if (!identity) return json({ error: 'no visitor cookie' }, 401);

    if (pathname === '/api/match') {
      if (request.headers.get('upgrade') !== 'websocket') return json({ error: 'expected a WebSocket' }, 426);
      // Browsers send the page's origin with a WebSocket: refuse other sites.
      if (request.headers.get('origin') !== url.origin) return json({ error: 'wrong origin' }, 403);
      const headers = new Headers({ upgrade: 'websocket', 'x-visitor': identity, 'x-visitor-ip': request.headers.get('cf-connecting-ip') ?? '' });
      return queue(env).fetch(new Request(url, { headers }));
    }
    if (request.method !== 'POST') return json({ error: 'not found' }, 404);
    const room = await roomFrom(request);
    if (!room) return json({ error: 'Send JSON with the room you were paired into' }, 400);
    if (pathname === '/api/token') {
      const token = await queue(env).token(identity, room);
      return token ? json({ token }) : json({ error: 'not your room' }, 403);
    }
    if (pathname === '/api/report') {
      return (await queue(env).report(identity, room)) ? new Response(null, { status: 204 }) : json({ error: 'not your room' }, 403);
    }
    return json({ error: 'not found' }, 404);
  },
} satisfies ExportedHandler<Env>;

// POST /api/token {"room": "...", "name": "...", "seat"?: "..."}: a connection
// token for one room, from purpleUMe's REST API (POST /v1/tokens).
//
// The file uses only fetch, Web Crypto and Response, with no SDK and no
// node: imports, so it runs unchanged as a Vercel function, on an edge runtime
// (Cloudflare Workers, Netlify Edge, Deno) and inside server/index.ts.

const API_URL = 'https://api.purpleume.com';
// Room names this page accepts: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
// Display names: 1 to 40 characters, no control characters.
export const NAME_MAX = 40;
// Requests per IP address per minute.
export const LIMIT = 10;
// Every room of this example starts with this, so its rooms stand out in the
// dashboard and a link can never name a room of another application.
export const ROOM_PREFIX = 'preact-';
const WINDOW_MS = 60_000;

// Counts requests per IP address. Kept in memory: each instance counts for
// itself, so the limit is a brake, not a wall.
const hits = new Map<string, { count: number; until: number }>();
export function allow(ip: string, now = Date.now()): boolean {
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
  const h = hits.get(ip);
  if (!h || h.until <= now) {
    hits.set(ip, { count: 1, until: now + WINDOW_MS });
    return true;
  }
  h.count++;
  return h.count <= LIMIT;
}

export type Input = { room: string; name: string; seat: unknown } | { error: string };

/** The checked room and name, or an error message. */
export function parse(body: unknown): Input {
  const b = (body ?? {}) as Record<string, unknown>;
  const room = typeof b.room === 'string' ? b.room.trim().toLowerCase() : '';
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!ROOM_RE.test(room)) return { error: 'room: 3 to 40 lowercase letters, digits or dashes' };
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  return { room, name, seat: b.seat ?? undefined };
}

// The SDK asks for a new token when it reconnects (getToken). It must come
// back as the same participant, so the first answer carries a "seat": the
// identity and an HMAC of it with the room. Only this server can make one.
async function seatMac(secret: string, room: string, identity: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(['preact seat', room, identity].join('\n'))));
  return btoa(String.fromCharCode(...mac)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function seatFor(secret: string, room: string, identity: string): Promise<string> {
  return `${identity}.${await seatMac(secret, room, identity)}`;
}
/** The identity in a seat made for this room, or null. */
export async function identityOf(secret: string, room: string, seat: unknown): Promise<string | null> {
  if (typeof seat !== 'string') return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !/^guest-[0-9a-f-]{36}$/.test(identity)) return null;
  const want = await seatMac(secret, room, identity);
  const given = seat.slice(dot + 1);
  // Compare every character, so the time taken does not tell how much matched.
  let diff = given.length ^ want.length;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ (given.charCodeAt(i) || 0);
  return diff === 0 ? identity : null;
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export async function POST(request: Request): Promise<Response> {
  // Vercel and server/index.ts both put the client's address first in X-Forwarded-For.
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || 'unknown';
  if (!allow(ip)) return json({ error: 'too many requests, slow down' }, 429);

  const secret = process.env.PURPLEUME_API_SECRET ?? '';
  if (!secret.startsWith('pum_sk_')) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  }

  const input = parse(await request.json().catch(() => null));
  if ('error' in input) return json({ error: input.error }, 400);

  // Anyone who opens the link gets a token here. In your application, check
  // who is signed in (or a signed invite in the link), decide whether they may
  // enter this room, and take the identity from your user id.
  const room = `${ROOM_PREFIX}${input.room}`;
  const kept = input.seat === undefined ? null : await identityOf(secret, room, input.seat);
  if (input.seat !== undefined && !kept) return json({ error: 'seat: not for this room' }, 400);
  const identity = kept ?? `guest-${crypto.randomUUID()}`;

  const res = await fetch(`${API_URL}/v1/tokens`, {
    method: 'POST',
    headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      room,
      identity,
      name: input.name,
      ttl: 600, // seconds to join; people already in the call stay connected
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    }),
  });
  if (res.status !== 201) {
    // {"error": {"code": "...", "message": "..."}}: logged here, not shown in full to the visitor.
    const err = ((await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null)?.error;
    console.error(`POST /v1/tokens answered ${res.status}: ${err?.code ?? ''} ${err?.message ?? ''}`);
    if (res.status === 401) return json({ error: 'The API key was refused. Check PURPLEUME_API_SECRET on the server' }, 502);
    return json({ error: `purpleUMe did not issue a token (${err?.code ?? res.status})` }, 502);
  }
  const { token } = (await res.json()) as { token: string };
  return json({ token, seat: await seatFor(secret, room, identity) });
}

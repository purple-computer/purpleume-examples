// The routes of the readings server, written against the web's Request and
// Response: the same code runs as a Vercel Function (api/index.ts) and as a
// Node.js server (server.ts, for Docker and Railway).
//
// Client:     GET /api/status, POST /api/readings (a hold with Stripe
//             Checkout), GET /api/readings/<id>, POST /api/readings/<id>/token|end
// Reader:     POST /api/reader/sign-in, POST /api/reader/availability,
//             GET /api/reader/readings, and the same reading routes
// Webhooks:   POST /api/webhooks/purpleume (the minutes), POST /api/webhooks/stripe;
//             the browser comes back from Checkout to GET /return
// Scheduler:  GET /api/cron/sweep
import { AccessToken, PurpleumeClient } from '@purpleume/server';

import { joinDecision, MINUTE_CHOICES, parsePrice, type Role } from './billing.js';
import { ConfigError } from './errors.js';
import { bearer, body, handle, json, passcodeMatches } from './http.js';
import { isLoopback } from './ip.js';
import { MemoryStore } from './memory-store.js';
import { handlePurpleumeWebhook } from './purpleume-webhook.js';
import { RedisStore } from './redis-store.js';
import { newClientId, seal, unseal, type Session } from './session.js';
import { newId, roomOf, type Reading, type Store } from './store.js';
import { createCheckout, currency, handleStripeWebhook, settlePayment, stripe } from './stripe.js';
import { endReading, sweep, type SweepDeps } from './sweep.js';
import { readerListItem, readingView } from './views.js';

/** The reader counts as available for this long after the app's last heartbeat. */
const HEARTBEAT_MS = 30_000;

function apiSecret(): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

let tokens: AccessToken | undefined;
function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** Closing rooms and charging; the tests pass stand-ins. */
let deps: SweepDeps = {
  closeRoom: (room) => new PurpleumeClient({ apiSecret: apiSecret() }).rooms.close(room),
  settle: (reading, amount) => settlePayment(stripe(), reading, amount),
};
export function setDeps(d: SweepDeps): void {
  deps = d;
}

let current: Store | undefined;
export function store(): Store {
  if (current) return current;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) current = new RedisStore(url, token);
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else current = new MemoryStore();
  return current;
}
export function setStore(s: Store): void {
  current = s;
}

/** The price of a minute, in the smallest unit of the currency. */
function pricePerMinute(): number {
  const p = parsePrice(process.env.PRICE_PER_MINUTE);
  if (typeof p === 'string') throw new ConfigError(p);
  return p;
}

/**
 * A connection token for one reading. The room and the identity come from
 * the reading and the role, never from the app.
 */
function mint(reading: Reading, role: Role): string {
  return accessToken().mint({
    room: reading.room,
    identity: role, // two people per room: "reader" and "client"
    name: role === 'client' ? reading.clientName : 'Reader',
    // Seconds to join; people already in the call stay connected. The SDK
    // asks for a new one (getToken) when it reconnects, and an ended reading
    // gets none.
    ttl: 300,
    // Written out: a token without grants allows everything. The Flutter SDK
    // sends no messages.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  });
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded ? forwarded.split(',')[0].trim() : (request.headers.get('x-real-ip')?.trim() ?? '');
  return isLoopback(ip) ? '' : ip;
}

async function limited(request: Request, id: string | null, kind: string, limit: number, windowSeconds: number): Promise<Response | null> {
  const ip = clientIp(request);
  const s = store();
  const ok = (!id || (await s.hit(`${kind}:id:${id}`, limit, windowSeconds))) && (!ip || (await s.hit(`${kind}:ip:${ip}`, limit * 4, windowSeconds)));
  return ok ? null : json({ error: 'too many requests, slow down' }, 429);
}

export function runSweep(): Promise<string[]> {
  return sweep(store(), deps, Date.now());
}

/**
 * The lazy check: move readings on (end them, charge them), at most once
 * every 10 seconds whoever asks. The apps ask for a reading's status every
 * few seconds during a reading. server.ts and the cron route cover the time
 * when nobody has the app open.
 */
export async function sweepSoon(): Promise<void> {
  try {
    if (!(await store().hit('sweep', 1, 10))) return;
    await runSweep();
  } catch (err) {
    console.error('sweep:', err);
  }
}

/** The reading, when this session may see it: the reader every reading, a client only their own. */
async function readingFor(id: string, session: Session | null): Promise<Reading | null> {
  if (!session || !/^[0-9a-f-]{36}$/.test(id)) return null;
  const reading = await store().reading(id);
  if (!reading) return null;
  if (session.role === 'client' && reading.clientId !== session.id) return null;
  return reading;
}

// The page Stripe sends the browser back to. It decides nothing: the webhook
// does. Its link opens the app again (the fortunetelling:// scheme is
// registered in AndroidManifest.xml and Info.plist).
const returnPage = (readingId: string) => `<!doctype html>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Back to the app</title>
<body style="font-family:system-ui,sans-serif;margin:2rem;line-height:1.5">
<p>You can go back to the app now. It offers Join once Stripe has confirmed the hold on your card.</p>
<p><a href="fortunetelling://reading/${encodeURIComponent(readingId)}" style="font-size:1.2rem">Back to the app</a></p>
</body>`;

export async function app(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } });
  if (method === 'GET' && pathname === '/return') {
    const id = url.searchParams.get('reading') ?? '';
    return new Response(returnPage(/^[0-9a-f-]{36}$/.test(id) ? id : ''), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }

  return handle(async () => {
    // POST /api/webhooks/purpleume: participant.joined and participant.left.
    // The minutes of a reading are counted from these.
    if (method === 'POST' && pathname === '/api/webhooks/purpleume') {
      const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
      if (!secret) throw new ConfigError('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
      // The signature covers the exact text, so do not use request.json().
      const result = await handlePurpleumeWebhook(await request.text(), request.headers, secret, store());
      await sweepSoon();
      return json({ received: result.status === 200 }, result.status);
    }

    // POST /api/webhooks/stripe: the only place where a reading becomes
    // authorized (Stripe holds the amount on the card).
    if (method === 'POST' && pathname === '/api/webhooks/stripe') {
      const secret = process.env.STRIPE_WEBHOOK_SECRET;
      if (!secret) throw new ConfigError('Set STRIPE_WEBHOOK_SECRET to receive Stripe webhooks (see the README).');
      const result = await handleStripeWebhook(await request.text(), request.headers.get('stripe-signature'), secret, store(), Date.now());
      return json({ received: result.status === 200 }, result.status);
    }

    // GET /api/cron/sweep: Vercel Cron (vercel.json) or any scheduler. With
    // CRON_SECRET set, only "Authorization: Bearer <CRON_SECRET>".
    if (method === 'GET' && pathname === '/api/cron/sweep') {
      const secret = process.env.CRON_SECRET;
      if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) return json({ error: 'unauthorized' }, 401);
      if (!secret && (await limited(request, null, 'cron', 10, 60))) return json({ error: 'too many requests, slow down' }, 429);
      return json({ done: await runSweep() });
    }

    // The reader's sign-in: one passcode, a stand-in for your sign-in.
    if (method === 'POST' && pathname === '/api/reader/sign-in') {
      const slow = await limited(request, null, 'sign-in', 10, 600);
      if (slow) return slow;
      if (!passcodeMatches('CONSULTANT_PASSCODE', (await body(request)).passcode)) return json({ error: 'wrong passcode' }, 401);
      return json({ session: seal({ role: 'reader' }) });
    }

    const session = unseal(bearer(request));
    await sweepSoon();

    // GET /api/status: whether the reader is available, the price of a
    // minute and the lengths a client can buy.
    if (method === 'GET' && pathname === '/api/status') {
      return json({ readerAvailable: (await store().readerAvailableUntil()) > Date.now(), pricePerMinute: pricePerMinute(), currency: currency(), choices: MINUTE_CHOICES });
    }

    if (pathname.startsWith('/api/reader/')) {
      if (session?.role !== 'reader') return json({ error: 'not signed in' }, 401);
      // POST { available }: the reader's app sends this every 10 seconds
      // while the reader waits. Clients can start only while it is fresh.
      if (method === 'POST' && pathname === '/api/reader/availability') {
        const available = (await body(request)).available === true;
        await store().readerHeartbeat(available ? Date.now() + HEARTBEAT_MS : 0);
        return json({ available });
      }
      // GET: the newest readings that were paid for.
      if (method === 'GET' && pathname === '/api/reader/readings') {
        const readings = (await store().recent(30)).filter((r) => r.status !== 'pending' && r.status !== 'expired');
        return json({ readings: readings.map(readerListItem) });
      }
      return json({ error: 'not found' }, 404);
    }

    // POST /api/readings { minutes, name }: starts a reading and answers with
    // the address of a Stripe Checkout page, where the client puts a hold on
    // their card for those minutes. The first reading gives the client a
    // session.
    if (method === 'POST' && pathname === '/api/readings') {
      const clientId = session?.role === 'client' ? session.id : newClientId();
      const slow = await limited(request, clientId, 'start', 10, 600);
      if (slow) return slow;
      const data = await body(request);
      const name = typeof data.name === 'string' ? data.name.trim().slice(0, 60) : '';
      if (!name) return json({ error: 'Enter your name.' }, 400);
      const minutes = Number(data.minutes);
      if (!(MINUTE_CHOICES as readonly number[]).includes(minutes)) return json({ error: `Choose ${MINUTE_CHOICES.join(', ')} minutes.` }, 400);
      const price = pricePerMinute();
      const s = stripe(); // a missing key is reported before anything is saved
      const now = Date.now();
      if ((await store().readerAvailableUntil()) <= now) return json({ error: 'The reader is not available right now.' }, 409);

      const id = newId();
      const reading: Reading = {
        id,
        room: roomOf(id),
        clientId,
        clientName: name,
        maxMinutes: minutes,
        pricePerMinute: price,
        currency: currency(),
        status: 'pending',
        createdAt: now,
        checkoutSessionId: null,
        checkoutUrl: null,
        paymentIntentId: null,
        authorizedAt: null,
        endedAt: null,
        endReason: null,
        billedMinutes: null,
        amount: null,
      };
      await store().create(reading);
      const checkout = await createCheckout(s, reading, url.origin, now);
      await store().setCheckout(id, checkout.id, checkout.url);
      return json({ readingId: id, checkoutUrl: checkout.url, session: seal({ role: 'client', id: clientId }) }, 201);
    }

    const r = pathname.match(/^\/api\/readings\/([^/]+)(?:\/(token|end))?$/);
    if (r) {
      const reading = await readingFor(r[1], session);
      if (!reading || !session) return json({ error: 'no such reading' }, 404);
      const role: Role = session.role;
      // GET: the status and the minutes so far, from the webhooks.
      if (method === 'GET' && !r[2]) {
        const slow = await limited(request, null, 'status', 120, 60);
        if (slow) return slow;
        return json(readingView(reading, await store().presences(reading.id), role, Date.now()));
      }
      // POST token: only once Stripe holds the payment, never after the end.
      if (method === 'POST' && r[2] === 'token') {
        const slow = await limited(request, null, 'token', 30, 60);
        if (slow) return slow;
        const decision = joinDecision(reading);
        if (decision !== 'ok') return json({ error: decision }, decision === 'ended' ? 409 : 403);
        return json({ token: mint(reading, role) });
      }
      // POST end: either side ends the reading. The server closes the room
      // and charges the minutes shortly after, once the last webhooks are in.
      if (method === 'POST' && r[2] === 'end') {
        const ended = await endReading(store(), deps, reading, role === 'reader' ? 'ended_by_reader' : 'ended_by_client', Date.now());
        return json({ ended });
      }
    }
    return json({ error: 'not found' }, 404);
  });
}

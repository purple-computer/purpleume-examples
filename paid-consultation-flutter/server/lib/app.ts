// The routes of the consultation server, written against the web's Request
// and Response: the same code runs as a Vercel Function (api/index.ts) and as
// a Node.js server (server.ts, for Docker and Railway).
//
// Client:      GET /api/slots, POST /api/bookings (holds a slot, answers with
//              the Stripe Checkout address), GET /api/bookings/<id>,
//              POST /api/bookings/<id>/token
// Consultant:  POST /api/consultant/sign-in, GET|POST /api/consultant/slots,
//              DELETE /api/consultant/slots/<id>, and the same booking routes
// Stripe:      POST /api/webhooks/stripe; the browser comes back to GET /return
// Scheduler:   GET /api/cron/close-rooms
import { AccessToken, PurpleumeClient } from '@purpleume/server';

import { closeEndedRooms } from './close-rooms.js';
import { ConfigError } from './errors.js';
import { bearer, body, handle, json, passcodeMatches } from './http.js';
import { isLoopback } from './ip.js';
import { MemoryStore } from './memory-store.js';
import { RedisStore } from './redis-store.js';
import { HOLD_MS, slotError, tokenDecision } from './rules.js';
import { newClientId, seal, unseal, type Session } from './session.js';
import { holdsSlot, newId, newRoomName, type Booking, type Store } from './store.js';
import { createCheckout, currency, handleStripeWebhook, stripe } from './stripe.js';
import { bookingView, consultantSlots, publicSlots } from './views.js';

function apiSecret(): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

let tokens: AccessToken | undefined;
/** Signs connection tokens locally, without a request to purpleUMe. */
function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** Closing a booking's room when its time is over; the tests pass a stand-in. */
let closeRoom: (room: string) => Promise<void> = (room) => new PurpleumeClient({ apiSecret: apiSecret() }).rooms.close(room);
export function setCloseRoom(fn: (room: string) => Promise<void>): void {
  closeRoom = fn;
}

let current: Store | undefined;
export function store(): Store {
  if (current) return current;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) current = new RedisStore(url, token);
  // Each request can run in a different instance on Vercel: bookings in
  // memory would be lost between requests.
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else current = new MemoryStore();
  return current;
}
export function setStore(s: Store): void {
  current = s;
}

/**
 * A connection token for one booking. The room and the identity come from the
 * booking and the role, never from the app.
 */
function mint(booking: Booking, role: Session['role'], ttl: number): string {
  return accessToken().mint({
    room: booking.room,
    identity: role, // two people per room: "consultant" and "client"
    name: role === 'client' ? booking.clientName : 'Consultant',
    // Seconds to join. Never past the end of the slot (see lib/rules.ts).
    ttl,
    // Written out: a token without grants allows everything. The Flutter SDK
    // sends no messages.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  });
}

/**
 * The client's IP address as the hosting platform reports it, or "" when the
 * server runs without a proxy in front (on your computer).
 */
function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded ? forwarded.split(',')[0].trim() : (request.headers.get('x-real-ip')?.trim() ?? '');
  return isLoopback(ip) ? '' : ip;
}

/** 429 when the caller is over the limit for this kind of request. */
async function limited(request: Request, id: string | null, kind: string, limit: number, windowSeconds: number): Promise<Response | null> {
  const ip = clientIp(request);
  const s = store();
  const ok = (!id || (await s.hit(`${kind}:id:${id}`, limit, windowSeconds))) && (!ip || (await s.hit(`${kind}:ip:${ip}`, limit * 4, windowSeconds)));
  return ok ? null : json({ error: 'too many requests, slow down' }, 429);
}

/**
 * The lazy check: close the rooms of consultations that have ended, at most
 * once every 30 seconds whoever asks. The apps ask for a booking's status
 * every few seconds, so a room is closed soon after its end while anyone is
 * still on the screen. server.ts and the cron route cover the rest.
 */
export async function closeEndedRoomsSoon(): Promise<void> {
  try {
    if (!(await store().hit('close-rooms', 1, 30))) return;
    await closeEndedRooms(store(), closeRoom, Date.now());
  } catch (err) {
    console.error('closing ended rooms:', err);
  }
}

/** The booking, when this session may see it: the consultant every booking, a client only their own. */
async function bookingFor(id: string, session: Session | null): Promise<Booking | null> {
  if (!session || !/^[0-9a-f-]{36}$/.test(id)) return null;
  const booking = await store().booking(id);
  if (!booking) return null;
  if (session.role === 'client' && booking.clientId !== session.id) return null;
  return booking;
}

// The page Stripe sends the browser back to. It decides nothing: the webhook
// does. Its link opens the app again (the paidconsultation:// scheme is
// registered in AndroidManifest.xml and Info.plist).
const returnPage = (bookingId: string) => `<!doctype html>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Back to the app</title>
<body style="font-family:system-ui,sans-serif;margin:2rem;line-height:1.5">
<p>You can go back to the app now. It shows the booking as paid once Stripe has confirmed the payment.</p>
<p><a href="paidconsultation://booking/${encodeURIComponent(bookingId)}" style="font-size:1.2rem">Back to the app</a></p>
</body>`;

export async function app(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } });
  if (method === 'GET' && pathname === '/return') {
    const id = url.searchParams.get('booking') ?? '';
    return new Response(returnPage(/^[0-9a-f-]{36}$/.test(id) ? id : ''), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }

  return handle(async () => {
    // POST /api/webhooks/stripe: the only place where a booking becomes paid.
    if (method === 'POST' && pathname === '/api/webhooks/stripe') {
      const secret = process.env.STRIPE_WEBHOOK_SECRET;
      if (!secret) throw new ConfigError('Set STRIPE_WEBHOOK_SECRET to receive Stripe webhooks (see the README).');
      // The signature covers the exact text, so do not use request.json().
      const result = await handleStripeWebhook(await request.text(), request.headers.get('stripe-signature'), secret, store(), Date.now());
      return json({ received: result.status === 200 }, result.status);
    }

    // GET /api/cron/close-rooms: Vercel Cron (vercel.json) or any scheduler.
    // With CRON_SECRET set, only "Authorization: Bearer <CRON_SECRET>".
    if (method === 'GET' && pathname === '/api/cron/close-rooms') {
      const secret = process.env.CRON_SECRET;
      if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) return json({ error: 'unauthorized' }, 401);
      if (!secret && (await limited(request, null, 'cron', 10, 60))) return json({ error: 'too many requests, slow down' }, 429);
      return json({ closed: await closeEndedRooms(store(), closeRoom, Date.now()) });
    }

    // The consultant's sign-in: one passcode, a stand-in for your sign-in.
    // Few tries per IP address, so it cannot be guessed by trying.
    if (method === 'POST' && pathname === '/api/consultant/sign-in') {
      const slow = await limited(request, null, 'sign-in', 10, 600);
      if (slow) return slow;
      if (!passcodeMatches('CONSULTANT_PASSCODE', (await body(request)).passcode)) return json({ error: 'wrong passcode' }, 401);
      return json({ session: seal({ role: 'consultant' }) });
    }

    const session = unseal(bearer(request));
    await closeEndedRoomsSoon();

    // GET /api/slots: the slots a client can book.
    if (method === 'GET' && pathname === '/api/slots') {
      const slow = await limited(request, null, 'slots', 60, 60);
      if (slow) return slow;
      const now = Date.now();
      return json({ slots: publicSlots(await store().slots(now), currency(), now) });
    }

    // POST /api/bookings { slotId, name }: holds the slot for the client and
    // answers with the address of a Stripe Checkout page, which the app opens
    // in the browser. The booking stays pending until Stripe's webhook says
    // it was paid. The first booking gives the client a session.
    if (method === 'POST' && pathname === '/api/bookings') {
      const clientId = session?.role === 'client' ? session.id : newClientId();
      const slow = await limited(request, clientId, 'book', 10, 600);
      if (slow) return slow;
      const data = await body(request);
      const name = typeof data.name === 'string' ? data.name.trim().slice(0, 60) : '';
      if (!name) return json({ error: 'Enter your name.' }, 400);
      stripe(); // a missing key is reported before the slot is held

      const now = Date.now();
      const found = (await store().slots(now)).find(({ slot }) => slot.id === data.slotId);
      if (!found || found.slot.start <= now) return json({ error: 'This slot is not available.' }, 404);
      if (holdsSlot(found.booking, now)) return json({ error: 'Someone else has just booked this slot.' }, 409);

      const booking: Booking = {
        id: newId(),
        slotId: found.slot.id,
        start: found.slot.start,
        end: found.slot.end,
        price: found.slot.price,
        status: 'pending',
        clientId,
        clientName: name,
        holdUntil: now + HOLD_MS,
        checkoutSessionId: null,
        checkoutUrl: null,
        room: newRoomName(),
        closed: false,
      };
      const held = await store().hold(booking, now);
      if (held === 'missing') return json({ error: 'This slot is not available.' }, 404);
      if (held === 'taken') return json({ error: 'Someone else has just booked this slot.' }, 409);

      let checkout: { id: string; url: string };
      try {
        checkout = await createCheckout(booking, url.origin, now);
      } catch (err) {
        await store().release(booking.id, null);
        throw err;
      }
      await store().setCheckout(booking.id, checkout.id, checkout.url);
      return json({ bookingId: booking.id, checkoutUrl: checkout.url, session: seal({ role: 'client', id: clientId }) }, 201);
    }

    const b = pathname.match(/^\/api\/bookings\/([^/]+)(\/token)?$/);
    if (b) {
      const booking = await bookingFor(b[1], session);
      if (!booking || !session) return json({ error: 'no such booking' }, 404);
      // GET /api/bookings/<id>: the status. The client's app asks every few
      // seconds to see the payment arrive from the webhook; both apps to know
      // when the consultation can start and when it is over.
      if (method === 'GET' && !b[2]) {
        const slow = await limited(request, null, 'status', 120, 60);
        if (slow) return slow;
        return json(bookingView(booking, session.role, Date.now()));
      }
      // POST /api/bookings/<id>/token: only for a paid booking, only from a
      // few minutes before the start until the end, and never valid past the
      // end. The app asks again (getToken) when the SDK reconnects.
      if (method === 'POST' && b[2]) {
        const slow = await limited(request, null, 'token', 30, 60);
        if (slow) return slow;
        const decision = tokenDecision(booking, Date.now());
        if (!decision.ok) return json({ error: decision.error }, decision.status);
        return json({ token: mint(booking, session.role, decision.ttl) });
      }
    }

    // The consultant's slots.
    if (pathname.startsWith('/api/consultant/')) {
      if (session?.role !== 'consultant') return json({ error: 'sign in first' }, 401);
      const slow = await limited(request, null, 'consultant', 120, 60);
      if (slow) return slow;
      if (pathname === '/api/consultant/slots') {
        // GET: every slot that has not ended, with its booking.
        if (method === 'GET') {
          const now = Date.now();
          return json({ slots: consultantSlots(await store().slots(now), currency(), now) });
        }
        // POST { start: "<ISO 8601>", minutes, price }: publishes a slot. The
        // price is in cents.
        if (method === 'POST') {
          const data = await body(request);
          const input = { start: Date.parse(String(data.start)), minutes: Number(data.minutes), price: Number(data.price) };
          const error = slotError(input, Date.now());
          if (error) return json({ error }, 400);
          const slot = { id: newId(), start: input.start, end: input.start + input.minutes * 60_000, price: input.price, bookingId: null };
          if ((await store().addSlot(slot)) === 'overlap') return json({ error: 'This slot overlaps another one.' }, 409);
          return json({ id: slot.id }, 201);
        }
      }
      const s = pathname.match(/^\/api\/consultant\/slots\/([^/]+)$/);
      if (s && method === 'DELETE') {
        const result = await store().deleteSlot(s[1], Date.now());
        if (result === 'missing') return json({ error: 'no such slot' }, 404);
        if (result === 'booked') return json({ error: 'This slot is booked.' }, 409);
        return json({ deleted: true });
      }
    }
    return json({ error: 'not found' }, 404);
  });
}

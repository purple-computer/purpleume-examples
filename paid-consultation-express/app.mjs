// The Express app: slots, bookings with Stripe Checkout, the Stripe webhook,
// tokens for a paid booking, and closing rooms when the slot ends. server.mjs
// starts it; the tests build it with made-up secrets and fake clients.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { AccessToken, PurpleumeClient } from '@purpleume/server';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import Stripe from 'stripe';

import { Bookings, bookingView, consultantSlots, publicSlots, slotError, tokenDecision } from './bookings.mjs';
import { createCheckout, handleStripeWebhook } from './stripe.mjs';

const CONSULTANT_COOKIE = 'paid-consultation-consultant';
const CLIENT_COOKIE = 'paid-consultation-client';
const SESSION_SECONDS = 12 * 3600;
/** How often the server closes the rooms of consultations that have ended. */
export const CLOSE_EVERY_MS = 30_000;

/**
 * @param {object} config
 * @param {string} config.apiSecret            PURPLEUME_API_SECRET
 * @param {string} config.consultantPasscode   CONSULTANT_PASSCODE, at least 12 characters
 * @param {string} [config.stripeSecretKey]    STRIPE_SECRET_KEY
 * @param {string} [config.stripeApiBase]      STRIPE_API_BASE, for tests against a stand-in for Stripe only
 * @param {string} [config.stripeWebhookSecret] STRIPE_WEBHOOK_SECRET
 * @param {string} [config.currency]           CURRENCY, default usd
 * @param {boolean} [config.trustProxy]        TRUST_PROXY=1 behind Render's or Railway's proxy
 * @param {object} [config.stripe]             the Stripe client (tests pass a fake)
 * @param {object} [config.rest]               the purpleUMe REST client (tests pass a fake)
 * @param {Bookings} [config.bookings]
 */
export function createApp(config) {
  const bookings = config.bookings ?? new Bookings();
  const currency = (config.currency || 'usd').toLowerCase();
  const passcode = config.consultantPasscode ?? '';
  // Tokens are signed locally, without a request to purpleUMe.
  const signer = config.apiSecret ? new AccessToken({ apiSecret: config.apiSecret }) : null;
  const rest = config.rest ?? (config.apiSecret ? new PurpleumeClient({ apiSecret: config.apiSecret }) : null);
  const base = config.stripeApiBase ? new URL(config.stripeApiBase) : null;
  const stripeOptions = base ? { host: base.hostname, port: Number(base.port || (base.protocol === 'http:' ? 80 : 443)), protocol: base.protocol === 'http:' ? 'http' : 'https' } : {};
  const stripe = config.stripe ?? (config.stripeSecretKey ? new Stripe(config.stripeSecretKey, stripeOptions) : null);

  // The server runs all the time, so it closes ended rooms on a timer.
  if (rest) {
    const timer = setInterval(() => {
      closeEndedRooms(bookings, (room) => rest.rooms.close(room), Date.now()).catch((err) => console.error('closing ended rooms:', err));
    }, CLOSE_EVERY_MS);
    timer.unref();
  }

  const app = express();
  app.disable('x-powered-by');
  // With a proxy in front, req.ip and req.secure come from its X-Forwarded-* headers.
  if (config.trustProxy) app.set('trust proxy', 1);

  app.get('/healthz', (_req, res) => res.type('text').send('ok'));

  // The Stripe webhook comes before express.json(): the signature covers the
  // exact bytes, so it reads the raw body. It is the only place where a
  // booking becomes paid.
  app.post('/webhooks/stripe', express.raw({ type: '*/*', limit: '256kb' }), (req, res) => {
    if (!config.stripeWebhookSecret) return res.status(500).send('Set STRIPE_WEBHOOK_SECRET');
    const result = handleStripeWebhook(req.body, req.get('stripe-signature'), config.stripeWebhookSecret, bookings, Date.now());
    res.status(result.status).send(result.note);
  });

  app.use(express.json({ limit: '4kb' }));
  app.use('/api', (_req, res, next) => {
    res.set('cache-control', 'no-store');
    if (!signer) return res.status(500).json({ error: 'Set PURPLEUME_API_SECRET on the server' });
    if (passcode.length < 12) return res.status(500).json({ error: 'Set CONSULTANT_PASSCODE to at least 12 characters' });
    next();
  });
  const limit = (windowMs, max) =>
    rateLimit({ windowMs, limit: max, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'too many requests, slow down' } });
  app.use('/api', limit(60_000, config.limitPerMinute ?? 120));

  // ---- The consultant: a mock sign-in with one passcode ----

  const sign = (value) => createHmac('sha256', passcode).update(value).digest('base64url');
  // The cookie is signed with the passcode, so changing the passcode signs everyone out.
  function isConsultant(req) {
    const m = cookie(req, CONSULTANT_COOKIE).match(/^(\d+)\.([\w-]+)$/);
    return !!m && Number(m[1]) * 1000 > Date.now() && same(m[2], sign(`consultant.${m[1]}`));
  }
  function consultantOnly(req, res, next) {
    if (!isConsultant(req)) return res.status(401).json({ error: 'sign in first' });
    next();
  }

  app.get('/api/consultant/session', (req, res) => res.json({ signedIn: isConsultant(req) }));
  app.post('/api/consultant/session', limit(600_000, config.signInLimit ?? 10), (req, res) => {
    if (!same(req.body?.passcode, passcode)) return res.status(401).json({ error: 'wrong passcode' });
    const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
    res.cookie(CONSULTANT_COOKIE, `${expires}.${sign(`consultant.${expires}`)}`, {
      httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: SESSION_SECONDS * 1000, path: '/',
    });
    res.json({ signedIn: true });
  });
  app.delete('/api/consultant/session', (_req, res) => {
    res.clearCookie(CONSULTANT_COOKIE, { path: '/' });
    res.status(204).end();
  });

  // GET /api/consultant/slots: every slot that has not ended, with its booking.
  app.get('/api/consultant/slots', consultantOnly, (_req, res) => {
    const now = Date.now();
    res.json({ slots: consultantSlots(bookings.slots(now), currency, now) });
  });
  // POST /api/consultant/slots {"start": "<ISO 8601>", "minutes": 30, "price": 3000}. Cents.
  app.post('/api/consultant/slots', consultantOnly, (req, res) => {
    const input = { start: Date.parse(String(req.body?.start)), minutes: Number(req.body?.minutes), price: Number(req.body?.price) };
    const error = slotError(input, Date.now());
    if (error) return res.status(400).json({ error });
    const slot = bookings.addSlot(input);
    if (!slot) return res.status(409).json({ error: 'This slot overlaps another one.' });
    res.status(201).json({ id: slot.id });
  });
  app.delete('/api/consultant/slots/:id', consultantOnly, (req, res) => {
    const result = bookings.deleteSlot(req.params.id, Date.now());
    if (result === 'missing') return res.status(404).json({ error: 'no such slot' });
    if (result === 'booked') return res.status(409).json({ error: 'This slot is booked.' });
    res.status(204).end();
  });

  // ---- The client: anonymous, a random id in a cookie ----

  /** The client's id. Their bookings open only in the browser that holds it. */
  function clientId(req, res, create) {
    const id = cookie(req, CLIENT_COOKIE);
    if (/^c-[0-9a-f-]{36}$/.test(id)) return id;
    if (!create) return null;
    const fresh = `c-${randomUUID()}`;
    res.cookie(CLIENT_COOKIE, fresh, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 180 * 24 * 3600_000, path: '/' });
    return fresh;
  }

  // GET /api/slots: the slots a client can book.
  app.get('/api/slots', (_req, res) => {
    const now = Date.now();
    res.json({ slots: publicSlots(bookings.slots(now), currency, now) });
  });

  // POST /api/bookings {"slotId", "name"}: holds the slot and answers with the
  // address of a Stripe Checkout page. The booking stays pending until
  // Stripe's webhook says it was paid.
  app.post('/api/bookings', limit(600_000, config.bookLimit ?? 10), async (req, res) => {
    if (!stripe) return res.status(500).json({ error: 'Set STRIPE_SECRET_KEY on the server' });
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 60) : '';
    if (!name) return res.status(400).json({ error: 'Enter your name.' });
    const now = Date.now();
    const booking = bookings.hold(String(req.body?.slotId), clientId(req, res, true), name, now);
    if (booking === 'missing') return res.status(404).json({ error: 'This slot is not available.' });
    if (booking === 'taken') return res.status(409).json({ error: 'Someone else has just booked this slot.' });

    let session;
    try {
      session = await createCheckout(stripe, booking, { origin: `${req.protocol}://${req.get('host')}`, currency, now });
    } catch (err) {
      bookings.release(booking.id, null);
      throw err;
    }
    bookings.setCheckout(booking.id, session.id, session.url);
    res.status(201).json({ bookingId: booking.id, checkoutUrl: session.url });
  });

  /** The booking, when this request may see it as `as`: the consultant every booking, a client only their own. */
  function bookingFor(req) {
    const role = req.query.as;
    const booking = /^[0-9a-f-]{36}$/.test(req.params.id) ? bookings.booking(req.params.id) : null;
    if (!booking) return null;
    if (role === 'consultant' && isConsultant(req)) return { booking, role };
    if (role === 'client' && booking.clientId === clientId(req, null, false)) return { booking, role };
    return null;
  }

  // GET /api/bookings/:id?as=client|consultant: the status, asked every few seconds.
  app.get('/api/bookings/:id', (req, res) => {
    const found = bookingFor(req);
    if (!found) return res.status(404).json({ error: 'no such booking' });
    res.json(bookingView(found.booking, found.role, Date.now()));
  });

  // purpleume:excerpt start
  // POST /api/bookings/:id/token?as=client|consultant: a token for the
  // booking's room. Only for a paid booking, only from five minutes before the
  // start, and never valid past the end. The page passes this route as
  // getToken, so a reconnect asks again and is checked again.
  app.post('/api/bookings/:id/token', limit(60_000, 30), (req, res) => {
    const found = bookingFor(req);
    if (!found) return res.status(404).json({ error: 'no such booking' });
    const { booking, role } = found;
    const decision = tokenDecision(booking, Date.now());
    if (!decision.ok) return res.status(decision.status).json({ error: decision.error });
    const token = signer.mint({
      room: booking.room, // a new room for each booking, made by the server
      identity: role, // two people per room: "consultant" and "client"
      name: role === 'client' ? booking.clientName : 'Consultant',
      ttl: decision.ttl, // ten minutes, and never past the end of the slot
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'] },
      // Moderate this participant's video, whatever the project's default is.
      moderation: true,
    });
    res.json({ token });
  });
  // purpleume:excerpt end

  // ---- Pages ----

  const page = (file) => (_req, res) => res.sendFile(fileURLToPath(new URL(`public/${file}`, import.meta.url)));
  app.get('/consultant', page('consultant.html'));
  app.get(['/booking/:id', '/consultant/booking/:id'], page('booking.html'));
  app.use(express.static(fileURLToPath(new URL('public/', import.meta.url))));
  // The browser SDK is one ES module without imports: served as it is, no bundler.
  app.get('/rtc.js', (_req, res) => res.sendFile(fileURLToPath(new URL('node_modules/@purpleume/rtc/dist/index.js', import.meta.url))));
  app.use((_req, res) => res.status(404).json({ error: 'not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(err.status ?? 500).json({ error: err.status ? err.message : 'internal error' });
  });
  return app;
}

/**
 * Closes the room of every paid booking whose time is over: purpleUMe
 * disconnects whoever is still in it. Their tokens have expired by then and
 * the token route refuses new ones, so nobody can join again.
 */
export async function closeEndedRooms(bookings, closeRoom, now) {
  let closed = 0;
  for (const booking of bookings.dueToClose(now)) {
    try {
      await closeRoom(booking.room);
    } catch (err) {
      // not_found: nobody is in the room. Anything else is tried again next time.
      if (err?.code !== 'not_found') {
        console.error(`closing room ${booking.room}:`, err);
        continue;
      }
    }
    bookings.markClosed(booking.id);
    console.log(JSON.stringify({ event: 'room_closed', booking: booking.id, room: booking.room }));
    closed++;
  }
  return closed;
}

/** Compares digests, so that the time taken says nothing about the passcode. */
function same(given, expected) {
  if (typeof given !== 'string' || !expected) return false;
  return timingSafeEqual(createHash('sha256').update(given).digest(), createHash('sha256').update(expected).digest());
}

function cookie(req, name) {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

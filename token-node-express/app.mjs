// The Express app: sign-in, POST /token and POST /webhooks. server.mjs starts
// it; test/app.test.mjs builds it with made-up settings.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { AccessToken, verifyWebhook, WebhookSignatureError, isValidRoom } from '@purpleume/server';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';

// What each role may do in a room. Written out in full: anything left out of
// grants is allowed. This page has no chat, so nobody gets the message grant.
export const GRANTS = {
  host: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false },
  viewer: { publish: false, subscribe: true, sources: [], message: false },
};

// Seconds a token can be used to join. People already in the call stay
// connected after that; the page's getToken asks again when it reconnects.
export const TOKEN_TTL = 600;
const SESSION_HOURS = 8;
const NAME_MAX = 40;

/**
 * @param {object} config
 * @param {string} config.apiSecret       PURPLEUME_API_SECRET
 * @param {string} [config.webhookSecret] PURPLEUME_WEBHOOK_SECRET
 * @param {string} config.hostPasscode    HOST_PASSCODE: signs in as a host
 * @param {string} [config.viewerPasscode] VIEWER_PASSCODE: signs in as a viewer
 * @param {string[]} config.rooms         ROOMS: the rooms of this app
 * @param {string[]} [config.corsOrigins] CORS_ORIGINS: other origins of your front end
 * @param {boolean} [config.trustProxy]   TRUST_PROXY=1 behind Render's or Railway's proxy
 * @param {number} [config.limitPerMinute]
 * @param {(line: string) => void} [config.log]
 */
export function createApp(config) {
  const log = config.log ?? console.log;
  const app = express();
  app.disable('x-powered-by');
  // With a proxy in front, req.ip and req.secure come from its X-Forwarded-* headers.
  if (config.trustProxy) app.set('trust proxy', 1);

  const ready = Boolean(config.apiSecret) && (config.hostPasscode ?? '').length >= 12;
  // Tokens are signed locally, without a request to purpleUMe.
  const signer = ready ? new AccessToken({ apiSecret: config.apiSecret }) : null;
  const sessions = ready ? sessionCodec(config.apiSecret) : null;

  app.get('/healthz', (_req, res) => res.type('text').send('ok'));

  // The webhook route comes before express.json(): the signature covers the
  // exact bytes, so this route reads the raw body and parses it only after the check.
  const seen = new Set();
  app.post('/webhooks', express.raw({ type: '*/*', limit: '256kb' }), (req, res) => {
    if (!config.webhookSecret) return res.status(500).send('Set PURPLEUME_WEBHOOK_SECRET');
    let event;
    try {
      event = verifyWebhook(req.body, req.get('purpleume-signature'), config.webhookSecret);
    } catch (err) {
      if (err instanceof WebhookSignatureError) return res.status(400).send('invalid signature');
      throw err;
    }
    // Deliveries can repeat with the same id. Keep the ids in your database.
    if (seen.has(event.id)) return res.status(204).end();
    seen.add(event.id);
    if (seen.size > 10_000) seen.delete(seen.values().next().value);
    const who = event.data?.participant?.identity ?? '';
    log(`webhook ${event.type} ${event.data?.room?.name ?? ''} ${who}`.trim());
    res.status(204).end();
  });

  // Only your own front-end origins may call /login and /token from a browser.
  // The page in public/ is on the same origin and needs no CORS.
  if (config.corsOrigins?.length) {
    app.use(['/login', '/logout', '/token'], cors({ origin: config.corsOrigins, credentials: true, methods: ['POST'] }));
  }
  app.use(express.json({ limit: '4kb' }));
  const limiter = rateLimit({ windowMs: 60_000, limit: config.limitPerMinute ?? 20, standardHeaders: 'draft-8', legacyHeaders: false });
  app.use(['/login', '/token'], limiter);
  app.use((_req, res, next) => {
    res.set('cache-control', 'no-store');
    next();
  });

  const notReady = (res) => res.status(500).json({ error: 'Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more) on the server' });

  // Stand-in for your sign-in: a passcode per role. In your application this
  // is your existing login, and the session already holds the user's id.
  app.post('/login', (req, res) => {
    if (!sessions) return notReady(res);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    // eslint-disable-next-line no-control-regex
    if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
      return res.status(400).json({ error: `name: 1 to ${NAME_MAX} characters` });
    }
    let role = null;
    if (same(passcode, config.hostPasscode)) role = 'host';
    else if (config.viewerPasscode && same(passcode, config.viewerPasscode)) role = 'viewer';
    if (!role) return res.status(401).json({ error: 'wrong passcode' });
    // The identity is made here once and kept in the session, so every token
    // of this sign-in, and every reconnect, is the same participant.
    const user = { id: `user-${randomBytes(6).toString('hex')}`, name, role, exp: Date.now() + SESSION_HOURS * 3_600_000 };
    res.cookie('session', sessions.encode(user), {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure,
      maxAge: SESSION_HOURS * 3_600_000,
      path: '/',
    });
    res.json({ identity: user.id, name, role, rooms: config.rooms });
  });

  app.post('/logout', (_req, res) => {
    res.clearCookie('session', { path: '/' });
    res.status(204).end();
  });

  // Sets req.user from the session cookie, or answers 401.
  function requireUser(req, res, next) {
    if (!sessions) return notReady(res);
    const user = sessions.decode(cookie(req, 'session'));
    if (!user) return res.status(401).json({ error: 'sign in first' });
    req.user = user;
    next();
  }

  // purpleume:excerpt start
  app.post('/token', requireUser, (req, res) => {
    const room = typeof req.body?.room === 'string' ? req.body.room : '';
    if (!isValidRoom(room)) return res.status(400).json({ error: 'room: 1 to 128 characters of A-Z a-z 0-9 _ . : -' });
    // Which room: only the rooms of this app. Look up the user's membership
    // in your database here.
    if (!config.rooms.includes(room)) return res.status(403).json({ error: 'you may not enter this room' });
    // The identity and the grants come from the session, never from the body.
    const token = signer.mint({
      room,
      identity: req.user.id,
      name: req.user.name,
      ttl: TOKEN_TTL,
      grants: GRANTS[req.user.role],
    });
    log(`token ${req.user.id} ${req.user.role} ${room}`);
    res.json({ token, room, identity: req.user.id, role: req.user.role });
  });
  // purpleume:excerpt end

  app.use(express.static(fileURLToPath(new URL('public/', import.meta.url))));
  app.use((_req, res) => res.status(404).json({ error: 'not found' }));
  return app;
}

/** Compares two strings in constant time (hashing makes the lengths equal). */
function same(given, want) {
  if (!want) return false;
  const a = createHmac('sha256', 'passcode').update(given).digest();
  const b = createHmac('sha256', 'passcode').update(want).digest();
  return timingSafeEqual(a, b);
}

function cookie(req, name) {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

/**
 * A signed session cookie: base64url(JSON).HMAC. The HMAC key is derived from
 * the API key secret, so this example needs no second secret; with a real
 * session store you would not need this at all.
 */
export function sessionCodec(apiSecret) {
  const key = createHmac('sha256', apiSecret).update('token-node-express session v1').digest();
  const mac = (data) => createHmac('sha256', key).update(data).digest('base64url');
  return {
    encode(user) {
      const data = Buffer.from(JSON.stringify(user)).toString('base64url');
      return `${data}.${mac(data)}`;
    },
    decode(value) {
      const [data, sig] = String(value ?? '').split('.');
      if (!data || !sig) return null;
      const want = Buffer.from(mac(data));
      const got = Buffer.from(sig);
      if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
      try {
        const user = JSON.parse(Buffer.from(data, 'base64url').toString());
        if (typeof user.exp !== 'number' || user.exp < Date.now() || !(user.role in GRANTS)) return null;
        return user;
      } catch {
        return null;
      }
    },
  };
}

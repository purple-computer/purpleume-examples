// The Express app: tokens, raised hands, the stage and the host's console.
// server.mjs starts it; the tests build it with made-up settings and a fake
// REST client.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';
import express from 'express';
import { rateLimit } from 'express-rate-limit';

import { newStageIdentity, StageStore } from './store.mjs';

/** The one room of this application, unless ROOM_NAME says otherwise. */
export const ROOM = 'live-stage';
/** The host's identity when they go live from the browser. */
export const HOST_IDENTITY = 'host';
/** The identity of a broadcast from OBS over WHIP. */
export const STUDIO_IDENTITY = 'studio';
/** Seconds a browser token can be used to join; people already in the room stay. */
export const TOKEN_TTL = 600;
/** How long OBS can connect with a WHIP token. */
export const WHIP_HOURS = 4;
export const WHIP_SERVER = 'https://global.rtc.purpleume.com/whip';

const STAGE_GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false };
// Watch only: no track of any source can be published.
const VIEWER_GRANTS = { publish: false, subscribe: true, sources: [], message: false };

const VIEWER_COOKIE = 'live-stage-viewer';
/** A cookie value this application made: "c-" and a UUID. */
const COOKIE_RE = /^c-[0-9a-f-]{36}$/;
/** A viewer's id as viewerIdOf makes it. */
const VIEWER_RE = /^v-[0-9a-f]{32}$/;
const HOST_COOKIE = 'live-stage-host';
const HOST_SESSION_SECONDS = 12 * 3600;

/**
 * @param {object} config
 * @param {string} config.apiSecret         PURPLEUME_API_SECRET
 * @param {string} config.hostPasscode      HOST_PASSCODE, at least 12 characters
 * @param {string} [config.room]            ROOM_NAME, `live-stage` when unset
 * @param {boolean} [config.trustProxy]     TRUST_PROXY=1 behind Render's or Railway's proxy
 * @param {{ participants: { remove: Function } }} [config.rest]  the REST client (tests pass a fake)
 * @param {StageStore} [config.store]
 * @param {number} [config.limitScale]      multiplies every request limit (tests)
 */
export function createApp(config) {
  const room = config.room || ROOM;
  const store = config.store ?? new StageStore();
  const scale = config.limitScale ?? 1;
  // Tokens are signed locally, without a request to purpleUMe.
  const signer = config.apiSecret ? new AccessToken({ apiSecret: config.apiSecret }) : null;
  const rest = config.rest ?? (config.apiSecret ? new PurpleumeClient({ apiSecret: config.apiSecret }) : null);
  const passcodeProblem = !config.hostPasscode
    ? 'Set HOST_PASSCODE (see .env.example).'
    : config.hostPasscode.length < 12
      ? 'HOST_PASSCODE must be at least 12 characters.'
      : '';

  const app = express();
  app.disable('x-powered-by');
  // With a proxy in front, req.ip and req.secure come from its X-Forwarded-* headers.
  if (config.trustProxy) app.set('trust proxy', 1);

  app.get('/healthz', (_req, res) => res.type('text').send('ok'));

  app.use(express.json({ limit: '4kb' }));
  app.use('/api', (_req, res, next) => {
    res.set('cache-control', 'no-store');
    if (!signer) return res.status(500).json({ error: 'Set PURPLEUME_API_SECRET on the server (see .env.example).' });
    next();
  });

  // ---- Who is asking ------------------------------------------------------

  /**
   * The viewer's id: from a random value in a cookie, made on the first
   * visit. Viewers are anonymous here, so this is all the server knows about
   * them.
   */
  function viewerId(req, res, create) {
    let value = cookie(req, VIEWER_COOKIE);
    if (!COOKIE_RE.test(value)) {
      if (!create) return null;
      value = `c-${randomUUID()}`;
      res.cookie(VIEWER_COOKIE, value, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 30 * 24 * 3_600_000, path: '/' });
    }
    return viewerIdOf(config.apiSecret, value);
  }

  // The host's sign-in, a stand-in for your own: one shared passcode, checked
  // here, and a signed cookie that lasts 12 hours. Changing the passcode or
  // the API key signs every host out.
  const sessionKey = () => createHmac('sha256', config.apiSecret).update(`live-stage-host:${config.hostPasscode}`).digest();
  const signHost = (expires) => createHmac('sha256', sessionKey()).update(`host:${expires}`).digest('base64url');

  function isHost(req) {
    const [expires, mac] = cookie(req, HOST_COOKIE).split('.');
    if (!/^\d+$/.test(expires ?? '') || !mac) return false;
    if (Number(expires) < Date.now() / 1000) return false;
    return same(mac, signHost(Number(expires)));
  }

  // The visitor's IP address, for the per-IP limits. On your computer
  // everyone is 127.0.0.1, which says nothing about who they are.
  const ipOf = (req) => (/^(::1|127\.|::ffff:127\.)/.test(req.ip ?? '') ? '' : (req.ip ?? ''));

  /**
   * Counts the request against the limit of this kind for this viewer, and
   * 20 times that for the IP address (viewers behind one network share it).
   * Answers 429 and returns false when over.
   */
  function allowed(req, res, id, kind, limit) {
    const ip = ipOf(req);
    const n = limit * scale;
    const ok = store.hit(`${kind}:id:${id}`, n, 60) && (!ip || store.hit(`${kind}:ip:${ip}`, n * 20, 60));
    if (!ok) res.status(429).json({ error: 'too many requests, slow down' });
    return ok;
  }

  // ---- Tokens -------------------------------------------------------------

  // purpleume:excerpt start
  /**
   * A viewer's token, decided by the server from what the store says: a
   * view-only token in the audience, a token that can publish on stage.
   */
  function viewerToken(v) {
    const name = v.name || 'Guest';
    if (v.state === 'stage') {
      return signer.mint({
        room,
        identity: v.stageIdentity, // new for each turn on stage
        name,
        ttl: TOKEN_TTL,
        // Written out: a token without grants allows everything.
        grants: STAGE_GRANTS,
        // Moderate this guest's video, whatever the project's default is.
        moderation: true,
      });
    }
    return signer.mint({ room, identity: v.id, name, ttl: TOKEN_TTL, grants: VIEWER_GRANTS });
  }

  /**
   * Sends a guest back to the audience: the store first, so that the token
   * their page asks for next is view-only, then out of the room. With
   * `ban: true` the stage identity cannot join again until its token expires,
   * so the stage token the page still holds is of no use.
   */
  async function sendToAudience(viewer) {
    const identity = store.sendBack(viewer);
    if (!identity) return false;
    try {
      await rest.participants.remove(room, identity, { ban: true });
    } catch (err) {
      // not_found: they had already left the room, or never joined it.
      if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
    }
    return true;
  }
  // purpleume:excerpt end

  // ---- Viewers ------------------------------------------------------------

  // POST /api/join {name}: a viewer starts watching. The server decides the
  // room, the identity and what the token allows.
  app.post('/api/join', (req, res) => {
    const id = viewerId(req, res, true);
    if (!allowed(req, res, id, 'join', 20)) return;
    const viewer = store.touch(id, cleanName(req.body?.name));
    res.json({ state: viewer.state, token: viewerToken(viewer) });
  });

  // POST /api/token: a new token for where the viewer is now. The page asks
  // when it moves between the audience and the stage, and the SDK (getToken)
  // when it reconnects after the first token's 10 minutes.
  app.post('/api/token', (req, res) => {
    const id = viewerId(req, res, false);
    if (!id) return res.status(404).json({ error: 'join first' });
    if (!allowed(req, res, id, 'token', 30)) return;
    const viewer = store.touch(id);
    res.json({ state: viewer.state, token: viewerToken(viewer) });
  });

  // POST /api/hand {raised}: raises or lowers the viewer's hand.
  app.post('/api/hand', (req, res) => {
    const id = viewerId(req, res, false);
    if (!id) return res.status(404).json({ error: 'join first' });
    if (!allowed(req, res, id, 'hand', 20)) return;
    res.json({ state: store.setHand(id, req.body?.raised === true).state });
  });

  // POST /api/me: where the viewer is now. The page asks every 2 seconds
  // while the hand is up or it is on stage, which also tells the server that
  // the page is still open.
  app.post('/api/me', (req, res) => {
    const id = viewerId(req, res, false);
    if (!id) return res.status(404).json({ error: 'join first' });
    if (!allowed(req, res, id, 'me', 60)) return;
    res.json({ state: store.touch(id).state });
  });

  // POST /api/leave-stage: a guest steps off the stage by themselves.
  app.post('/api/leave-stage', async (req, res) => {
    const id = viewerId(req, res, false);
    if (!id) return res.status(204).end();
    if (!allowed(req, res, id, 'leave', 10)) return;
    await sendToAudience(id);
    res.status(204).end();
  });

  // ---- The host -----------------------------------------------------------

  app.use('/api/host', (_req, res, next) => {
    if (passcodeProblem) return res.status(500).json({ error: passcodeProblem });
    next();
  });

  // POST /api/host/sign-in {passcode}: 10 attempts per IP address in 10
  // minutes, so the passcode cannot be guessed quickly.
  const signInLimit = rateLimit({
    windowMs: 10 * 60_000,
    limit: 10 * scale,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'too many attempts, wait 10 minutes' },
  });
  app.post('/api/host/sign-in', signInLimit, (req, res) => {
    const passcode = req.body?.passcode;
    if (typeof passcode !== 'string' || !same(passcode, config.hostPasscode)) return res.status(401).json({ error: 'wrong passcode' });
    const expires = Math.floor(Date.now() / 1000) + HOST_SESSION_SECONDS;
    res.cookie(HOST_COOKIE, `${expires}.${signHost(expires)}`, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: HOST_SESSION_SECONDS * 1000, path: '/' });
    res.status(204).end();
  });

  app.post('/api/host/sign-out', (_req, res) => {
    res.clearCookie(HOST_COOKIE, { path: '/' });
    res.status(204).end();
  });

  // Every other host route: signed-in host only.
  app.use('/api/host', (req, res, next) => {
    if (!isHost(req)) return res.status(401).json({ error: 'sign in as the host' });
    next();
  });

  // POST /api/host/token: the host's token for the browser, to go live with
  // the camera and to see the stage.
  app.post('/api/host/token', (req, res) => {
    if (!allowed(req, res, 'host', 'host-token', 30)) return;
    res.json({
      token: signer.mint({ room, identity: HOST_IDENTITY, name: 'Host', ttl: TOKEN_TTL, grants: STAGE_GRANTS, moderation: true }),
    });
  });

  // POST /api/host/whip: the settings for OBS over WHIP. The token is the
  // stream key: OBS uses it every time it connects, so it lasts the whole
  // broadcast instead of 10 minutes.
  app.post('/api/host/whip', (req, res) => {
    if (!allowed(req, res, 'host', 'whip', 10)) return;
    const token = signer.mint({
      room,
      identity: STUDIO_IDENTITY, // one encoder at a time: a second one replaces the first
      name: 'Host',
      ttl: WHIP_HOURS * 3600,
      grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false },
      moderation: true,
    });
    res.json({ server: WHIP_SERVER, token, hours: WHIP_HOURS });
  });

  // POST /api/host/stage: raised hands and the guests on stage. The host's
  // page asks every 2 seconds.
  app.post('/api/host/stage', (req, res) => {
    if (!allowed(req, res, 'host', 'host-stage', 120)) return;
    const { hands, stage } = store.list();
    // Only what the host's page shows.
    const show = ({ id, name, stageIdentity }) => ({ id, name, identity: stageIdentity || undefined });
    res.json({ hands: hands.map(show), stage: stage.map(show) });
  });

  // POST /api/host/bring {viewer}: brings a viewer whose hand is up on stage.
  // Their page notices within 2 seconds, asks /api/token for a token that can
  // publish, and joins again with it.
  app.post('/api/host/bring', (req, res) => {
    if (!allowed(req, res, 'host', 'host-change', 60)) return;
    const viewer = req.body?.viewer;
    if (typeof viewer !== 'string' || !VIEWER_RE.test(viewer)) return res.status(400).json({ error: 'viewer is required' });
    const result = store.bring(viewer, newStageIdentity(viewer));
    if (result.status === 'full') return res.status(409).json({ error: 'the stage is full' });
    if (result.status === 'not_raised') return res.status(409).json({ error: 'that hand is no longer up' });
    res.status(204).end();
  });

  // POST /api/host/send-back {viewer}: the guest goes back to the audience.
  app.post('/api/host/send-back', async (req, res) => {
    if (!allowed(req, res, 'host', 'host-change', 60)) return;
    const viewer = req.body?.viewer;
    if (typeof viewer !== 'string' || !VIEWER_RE.test(viewer)) return res.status(400).json({ error: 'viewer is required' });
    await sendToAudience(viewer);
    res.status(204).end();
  });

  // ---- Pages --------------------------------------------------------------

  const page = (file) => fileURLToPath(new URL(`public/${file}`, import.meta.url));
  app.get('/host', (_req, res) => res.sendFile(page('host.html')));
  app.use(express.static(fileURLToPath(new URL('public/', import.meta.url))));
  // The browser SDK is one ES module without imports: served as it is, no bundler.
  app.get('/rtc.js', (_req, res) => res.sendFile(fileURLToPath(new URL('node_modules/@purpleume/rtc/dist/index.js', import.meta.url))));
  app.use((_req, res) => res.status(404).json({ error: 'not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });
  return app;
}

/** A display name as typed by a viewer: one line, at most 40 characters. */
export function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

/**
 * The viewer's id, and their identity in the room, for a cookie value.
 * Everyone in the room can see identities, so the identity is an HMAC of the
 * cookie value, not the value itself: with the cookie value, someone could
 * raise a hand or leave the stage as this viewer.
 */
export function viewerIdOf(apiSecret, cookieValue) {
  const mac = createHmac('sha256', apiSecret).update(`live-stage viewer\n${cookieValue}`).digest('hex');
  return `v-${mac.slice(0, 32)}`;
}

/** Compares digests, so the time taken says nothing about the passcode. */
function same(a, b) {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

function cookie(req, name) {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

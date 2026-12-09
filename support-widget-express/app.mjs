// The Express app: the widget's routes (CORS for the allowed sites), the agent
// console's routes (a passcode cookie), tokens, and hanging up. server.mjs
// starts it; the tests build it with made-up settings and a fake REST client.
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { AccessToken, PurpleumeClient } from '@purpleume/server';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';

import { Tickets, roomOf } from './tickets.mjs';

const AGENT_COOKIE = 'support-agent';
const SESSION_SECONDS = 12 * 3600;
const file = (path) => fileURLToPath(new URL(path, import.meta.url));

/**
 * @param {object} config
 * @param {string} config.apiSecret        PURPLEUME_API_SECRET
 * @param {string} config.agentPasscode    AGENT_PASSCODE, at least 12 characters
 * @param {string} [config.allowedOrigins] ALLOWED_ORIGINS, comma-separated
 * @param {boolean} [config.trustProxy]    TRUST_PROXY=1 behind Render's or Railway's proxy
 * @param {object} [config.rest]           the REST client (tests pass a fake)
 * @param {Tickets} [config.tickets]
 */
export function createApp(config) {
  const tickets = config.tickets ?? new Tickets();
  const passcode = config.agentPasscode ?? '';
  const allowed = parseOrigins(config.allowedOrigins ?? '');
  // Tokens are signed locally, without a request to purpleUMe.
  const signer = config.apiSecret ? new AccessToken({ apiSecret: config.apiSecret }) : null;
  const rest = config.rest ?? (config.apiSecret ? new PurpleumeClient({ apiSecret: config.apiSecret }) : null);
  setInterval(() => tickets.sweep(), 60_000).unref();

  const app = express();
  app.disable('x-powered-by');
  // With a proxy in front, req.ip and req.secure come from its X-Forwarded-* headers.
  if (config.trustProxy) app.set('trust proxy', 1);

  app.get('/healthz', (_req, res) => res.type('text').send('ok'));

  const limit = (windowMs, max) =>
    rateLimit({ windowMs, limit: max, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'too many requests, slow down' } });

  // ---- Which sites may embed the widget ----

  /** True when the page that sent the request is on this server itself. */
  const sameHost = (req, origin) => {
    try {
      return new URL(origin).host === req.get('host');
    } catch {
      return false;
    }
  };
  // Browsers send Origin on these requests (POST, and the preflight before
  // it), and a page cannot change it. A script outside a browser can, so this
  // decides which sites can embed the widget; it is not a sign-in.
  const originAllowed = (req) => {
    const origin = req.get('origin');
    return !!origin && (sameHost(req, origin) || allowed.includes(origin));
  };
  function widgetOrigin(req, res, next) {
    res.vary('Origin');
    if (!originAllowed(req)) return res.status(403).json({ error: 'this site may not use the widget' });
    next();
  }
  // Answers the preflight and adds the CORS headers for the allowed origin.
  const widgetCors = cors({ origin: true, methods: ['POST'], allowedHeaders: ['content-type'], maxAge: 600 });

  app.use(express.json({ limit: '16kb' }));
  app.use('/api', (_req, res, next) => {
    res.set('cache-control', 'no-store');
    if (!signer) return res.status(500).json({ error: 'Set PURPLEUME_API_SECRET on the server' });
    if (passcode.length < 12) return res.status(500).json({ error: 'Set AGENT_PASSCODE to at least 12 characters' });
    next();
  });
  app.use('/api', limit(60_000, config.limitPerMinute ?? 240));
  app.use('/api/visitor', widgetOrigin, widgetCors);

  /** The token of one side of a call. The room and the identity come from the server. */
  const mint = (ticket, identity, name, agent) =>
    signer.mint({
      room: roomOf(ticket.id),
      identity,
      name,
      ttl: 600, // seconds to join; people already in the call stay connected
      // Written out: a token without grants allows everything. Only the agent
      // may share a screen.
      grants: { publish: true, subscribe: true, sources: agent ? ['camera', 'microphone', 'screen'] : ['camera', 'microphone'], message: false },
    });

  /** Ends a call. When it had been answered, closes the room, which disconnects whoever is still in it. */
  async function endCall(id) {
    const before = tickets.end(id);
    if (before?.state !== 'accepted') return;
    try {
      await rest.rooms.close(roomOf(id));
    } catch (err) {
      // not_found: everyone had already left, and the room ended by itself.
      if (err?.code !== 'not_found') console.error('closing the room failed:', err?.code ?? err);
    }
  }

  // ---- Visitors: a ticket id and a key that only the widget holds ----

  /** The ticket, when the key is the one the widget got for it. */
  function visitorTicket(body) {
    if (typeof body?.ticket !== 'string' || !/^[0-9a-f-]{36}$/.test(body.ticket) || typeof body.key !== 'string') return null;
    const t = tickets.touch(body.ticket);
    return t && same(hashKey(body.key), t.keyHash) ? t : null;
  }

  // POST /api/visitor/call {"name", "page"}: the widget's button. Puts the
  // visitor in the queue; a few calls per address, so one script cannot fill it.
  app.post('/api/visitor/call', limit(600_000, config.callLimit ?? 5), (req, res) => {
    const origin = req.get('origin');
    const id = randomUUID();
    const key = randomBytes(24).toString('base64url');
    const ok = tickets.create({
      id,
      keyHash: hashKey(key),
      name: clean(req.body?.name, 40) || 'Visitor',
      page: cleanPage(req.body?.page, origin),
      origin,
      createdAt: Date.now(),
    });
    if (!ok) return res.status(503).json({ error: 'every agent is busy, try again in a few minutes' });
    console.log(`visitor waiting in ${roomOf(id)} from ${origin}`);
    // The key proves to this server that later requests come from this widget.
    res.json({ ticket: id, key });
  });

  // purpleume:excerpt start
  // POST /api/visitor/wait {"ticket", "key"}: the widget asks every 2 seconds.
  // Once an agent answers, the answer carries the visitor's token. The SDK
  // asks again (getToken) when it reconnects.
  app.post('/api/visitor/wait', (req, res) => {
    const t = visitorTicket(req.body);
    if (!t) return res.status(404).json({ status: 'ended' });
    if (t.state === 'ended') return res.json({ status: 'ended' });
    if (t.state === 'waiting') return res.json({ status: 'waiting', position: tickets.waiting().findIndex((q) => q.id === t.id) + 1 });
    res.json({ status: 'accepted', token: mint(t, `visitor-${t.id}`, t.name, false), agentName: t.agentName });
  });

  // POST /api/agent/accept {"id"}: the agent answers a visitor. Only one agent
  // gets each visitor; the others get 409. The room is support-<ticket>, a
  // new one for each visitor; it starts when the first of the two joins.
  app.post('/api/agent/accept', agentOnly, (req, res) => {
    const t = typeof req.body?.id === 'string' ? tickets.accept(req.body.id, req.agent.identity, req.agent.name) : null;
    if (!t) return res.status(409).json({ error: 'someone else answered, or the visitor left' });
    const token = mint(t, req.agent.identity, req.agent.name, true);
    res.json({ token, visitor: { name: t.name, page: t.page, site: t.origin } });
  });
  // purpleume:excerpt end

  // POST /api/visitor/end {"ticket", "key"}: the visitor left the queue or hung up.
  app.post('/api/visitor/end', async (req, res) => {
    const t = visitorTicket(req.body);
    if (t) await endCall(t.id);
    res.json({ status: 'ended' });
  });

  // ---- Agents: a mock sign-in with one passcode ----

  const sign = (value) => createHmac('sha256', passcode).update(`support-widget agent\n${value}`).digest('base64url');

  /** The signed-in agent ({ identity, name }) or null. */
  function agentOf(req) {
    const raw = cookie(req, AGENT_COOKIE);
    const dot = raw.lastIndexOf('.');
    if (dot < 0 || !same(raw.slice(dot + 1), sign(raw.slice(0, dot)))) return null;
    const [exp, sid, name] = raw.slice(0, dot).split('.');
    if (!(Number(exp) * 1000 > Date.now()) || !/^[0-9a-f]{24}$/.test(sid ?? '')) return null;
    return { identity: `agent-${sid}`, name: Buffer.from(name ?? '', 'base64url').toString() || 'Support' };
  }

  // Agent routes answer pages of this server only: the cookie is SameSite,
  // and a request from another site (with the agent's cookie) is refused too.
  function agentOnly(req, res, next) {
    const origin = req.get('origin');
    if (origin && !sameHost(req, origin)) return res.status(403).json({ error: 'wrong origin' });
    req.agent = agentOf(req);
    if (!req.agent) return res.status(401).json({ error: 'sign in first' });
    next();
  }

  app.get('/api/agent/session', (req, res) => {
    const agent = agentOf(req);
    res.json(agent ? { signedIn: true, name: agent.name } : { signedIn: false });
  });
  // POST /api/agent/session {"passcode", "name"}. Few tries per address, so
  // the passcode cannot be guessed by trying.
  app.post('/api/agent/session', limit(600_000, config.signInLimit ?? 10), (req, res) => {
    if (!same(req.body?.passcode, passcode)) return res.status(401).json({ error: 'wrong passcode' });
    const name = clean(req.body?.name, 40) || 'Support';
    const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
    const value = `${exp}.${randomBytes(12).toString('hex')}.${Buffer.from(name).toString('base64url')}`;
    res.cookie(AGENT_COOKIE, `${value}.${sign(value)}`, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: SESSION_SECONDS * 1000, path: '/' });
    res.json({ signedIn: true, name });
  });
  app.delete('/api/agent/session', (_req, res) => {
    res.clearCookie(AGENT_COOKIE, { path: '/' });
    res.status(204).end();
  });

  // GET /api/agent/queue: the visitors who are waiting, oldest first.
  app.get('/api/agent/queue', agentOnly, (_req, res) => {
    const now = Date.now();
    res.json({
      waiting: tickets.waiting().map((t) => ({ id: t.id, name: t.name, page: t.page, site: t.origin, waitedSeconds: Math.max(0, Math.round((now - t.createdAt) / 1000)) })),
    });
  });

  // POST /api/agent/token {"id"}: a new token for a call this agent answered (getToken).
  app.post('/api/agent/token', agentOnly, (req, res) => {
    const t = typeof req.body?.id === 'string' ? tickets.get(req.body.id) : null;
    if (!t || t.state !== 'accepted' || t.agent !== req.agent.identity) return res.status(404).json({ error: 'no such call' });
    res.json({ token: mint(t, req.agent.identity, req.agent.name, true) });
  });

  // POST /api/agent/end {"id"}: the agent hung up. The room is closed, so the
  // visitor's widget leaves the call too.
  app.post('/api/agent/end', agentOnly, async (req, res) => {
    const t = typeof req.body?.id === 'string' ? tickets.get(req.body.id) : null;
    if (!t || t.agent !== req.agent.identity) return res.status(404).json({ error: 'no such call' });
    await endCall(t.id);
    res.json({ status: 'ended' });
  });

  // ---- Files ----

  // The widget and the SDK are loaded by other sites' pages.
  const shared = (path) => (_req, res) => {
    res.set({ 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' });
    res.sendFile(file(path));
  };
  app.get('/widget.js', shared('public/widget.js'));
  // The browser SDK is one ES module without imports: served as it is, no bundler.
  app.get('/rtc.js', shared('node_modules/@purpleume/rtc/dist/index.js'));
  app.get('/agent', (_req, res) => res.sendFile(file('public/agent.html')));
  app.use(express.static(file('public/')));
  app.use((_req, res) => res.status(404).json({ error: 'not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') return res.status(err.status).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });
  return app;
}

/** ALLOWED_ORIGINS: the sites that may embed the widget, comma-separated. */
export function parseOrigins(value) {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      try {
        return new URL(s).origin;
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

/** Trims, drops control characters, and cuts to `max` characters. */
export function clean(value, max) {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return [...value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()].slice(0, max).join('');
}

/** The page the visitor was on, when it is an http(s) URL of the calling site. */
export function cleanPage(value, origin) {
  try {
    const u = new URL(String(value));
    return u.origin === origin ? clean(u.href, 300) : '';
  } catch {
    return '';
  }
}

const hashKey = (key) => createHash('sha256').update(String(key)).digest('hex');

/** Compares digests, so that the time taken says nothing about the value. */
function same(a, b) {
  if (typeof a !== 'string' || !b) return false;
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(String(b)).digest());
}

function cookie(req, name) {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

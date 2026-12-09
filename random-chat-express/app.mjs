// The Express app: matching, tokens, reports and the webhook. server.mjs
// starts it; the tests build it with made-up settings and a fake REST client.
import { createHmac, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { AccessToken, ApiError, PurpleumeClient, verifyWebhook, WebhookSignatureError } from '@purpleume/server';
import express from 'express';
import { rateLimit } from 'express-rate-limit';

import { BAN_MS, MatchQueue } from './queue.mjs';

/** Seconds a token can be used to join; people already in the call stay connected. */
export const TOKEN_TTL = 600;
/** How long POST /api/match holds a request before answering `waiting`. */
export const HOLD_MS = 25_000;
// Chat lines travel as room messages on this topic.
export const CHAT_TOPIC = 'chat';
// Written out: a token without grants allows everything.
export const GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true };

const COOKIE = 'rc-visitor';
const COOKIE_RE = /^u-[0-9a-f-]{36}$/;

/**
 * @param {object} config
 * @param {string} config.apiSecret        PURPLEUME_API_SECRET
 * @param {string} [config.webhookSecret]  PURPLEUME_WEBHOOK_SECRET
 * @param {boolean} [config.trustProxy]    TRUST_PROXY=1 behind Render's or Railway's proxy
 * @param {number} [config.holdMs]         how long a match request waits
 * @param {{ participants: { remove: Function } }} [config.rest]  the REST client (tests pass a fake)
 * @param {MatchQueue} [config.queue]
 * @param {(line: string) => void} [config.log]
 */
export function createApp(config) {
  const log = config.log ?? console.log;
  const holdMs = config.holdMs ?? HOLD_MS;
  const queue = config.queue ?? new MatchQueue();
  // Tokens are signed locally, without a request to purpleUMe.
  const signer = config.apiSecret ? new AccessToken({ apiSecret: config.apiSecret }) : null;
  const rest = config.rest ?? (config.apiSecret ? new PurpleumeClient({ apiSecret: config.apiSecret }) : null);
  setInterval(() => queue.sweep(), 60_000).unref();

  const app = express();
  app.disable('x-powered-by');
  // With a proxy in front, req.ip and req.secure come from its X-Forwarded-* headers.
  if (config.trustProxy) app.set('trust proxy', 1);

  app.get('/healthz', (_req, res) => res.type('text').send('ok'));

  // The webhook route comes before express.json(): the signature covers the
  // exact bytes, so it reads the raw body and parses it only after the check.
  const seen = new Set();
  app.post('/webhooks/purpleume', express.raw({ type: '*/*', limit: '256kb' }), async (req, res) => {
    if (!config.webhookSecret || !rest) return res.status(500).send('Set PURPLEUME_WEBHOOK_SECRET');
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

    if (event.type === 'moderation.flagged') {
      const room = event.data.room?.name;
      const identity = event.data.participant?.identity;
      if (room && identity) {
        // This example's rule: whoever is flagged leaves the call and is kept
        // out of matching for a day. Change it to suit your service.
        queue.ban(identity, queue.call(identity)?.ip ?? '', BAN_MS);
        await removeWithBan(rest, room, identity);
        log(JSON.stringify({ event: event.type, room, identity, category: event.data.category, action: event.data.action }));
      }
    } else if (event.type === 'moderation.paused' || event.type === 'moderation.resumed') {
      log(JSON.stringify({ event: event.type, reason: event.data.reason }));
    }
    res.status(204).end();
  });

  app.use(express.json({ limit: '4kb' }));
  app.use('/api', (_req, res, next) => {
    res.set('cache-control', 'no-store');
    if (!signer) return res.status(500).json({ error: 'Set PURPLEUME_API_SECRET on the server' });
    next();
  });
  // A brake on scripts: requests per IP address and minute.
  app.use('/api', rateLimit({ windowMs: 60_000, limit: config.limitPerMinute ?? 120, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'too many requests, slow down' } }));

  /**
   * The visitor's identity. People are anonymous here: a random id in a
   * cookie is all the server knows about them. The identity shown in the room
   * is an HMAC of the cookie, so the other person cannot act as this visitor.
   */
  function visitor(req, res, create) {
    let value = cookie(req, COOKIE);
    if (!COOKIE_RE.test(value)) {
      if (!create) return null;
      value = `u-${randomUUID()}`;
      res.cookie(COOKIE, value, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 30 * 24 * 3_600_000, path: '/' });
    }
    return `v-${createHmac('sha256', config.apiSecret).update(`random-chat-express identity\n${value}`).digest('hex').slice(0, 32)}`;
  }

  // The visitor's IP address, to ban it with them. On your computer everyone
  // is 127.0.0.1, which says nothing about who they are.
  const ipOf = (req) => (/^(::1|127\.|::ffff:127\.)/.test(req.ip ?? '') ? '' : (req.ip ?? ''));

  const mint = (room, identity) =>
    signer.mint({
      room,
      identity,
      ttl: TOKEN_TTL,
      grants: GRANTS,
      // Moderate this participant's video, whatever the project's default is.
      moderation: true,
    });

  // purpleume:excerpt start
  // POST /api/match: held open until a partner turns up (long polling), then
  // both waiting requests are answered with the same new room and a token
  // each. The browser never picks the room or the identity.
  app.post('/api/match', async (req, res) => {
    const id = visitor(req, res, true);
    const gone = new AbortController();
    res.on('close', () => gone.abort());

    const result = await queue.match(id, ipOf(req), holdMs, gone.signal);
    if (res.writableEnded || gone.signal.aborted) return;
    if (result.status === 'banned') return res.status(403).json({ status: 'banned' });
    if (result.status === 'waiting') return res.json({ status: 'waiting' });
    res.json({ status: 'matched', room: result.room, token: mint(result.room, id) });
  });

  // POST /api/token: a new token for the visitor's current call only. The SDK
  // asks for it (getToken) when it reconnects after the first token expired.
  app.post('/api/token', (req, res) => {
    const id = visitor(req, res, false);
    const call = id && queue.call(id);
    if (!call?.active) return res.status(404).json({ error: 'no match' });
    res.json({ token: mint(call.room, id) });
  });
  // purpleume:excerpt end

  // POST /api/leave: out of the line and out of the current call.
  app.post('/api/leave', (req, res) => {
    const id = visitor(req, res, false);
    if (id) queue.leave(id);
    res.status(204).end();
  });

  // POST /api/report: the server knows whom the visitor was paired with, so
  // the browser sends nothing and cannot report a stranger it never met.
  app.post('/api/report', async (req, res) => {
    const id = visitor(req, res, false);
    const call = id && queue.call(id);
    if (!call) return res.status(404).json({ error: 'no match' });
    // Out of matching first, so they stay out even if the request below fails.
    queue.ban(call.peer, call.peerIp, BAN_MS);
    await removeWithBan(rest, call.room, call.peer);
    // A real service keeps reports in a database and reviews them.
    log(JSON.stringify({ event: 'report', room: call.room, reporter: id, reported: call.peer }));
    res.status(204).end();
  });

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

/** Removes a participant and keeps them out of the room. not_found: already gone. */
async function removeWithBan(rest, room, identity) {
  try {
    await rest.participants.remove(room, identity, { ban: true });
  } catch (err) {
    if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
  }
}

function cookie(req, name) {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

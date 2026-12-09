// The station's Express server: listener tokens for the player, the studio's
// WHIP token, the studio panel (requests, listeners, now playing) and the
// files. server.mjs starts it; the tests build it with made-up secrets and a
// fake REST client.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { AccessToken, PurpleumeClient } from '@purpleume/server';
import express from 'express';
import { rateLimit } from 'express-rate-limit';

// The WHIP endpoint of the region in the token. During the beta: global.
export const WHIP_URL = 'https://global.rtc.purpleume.com/whip';
/** The identity FFmpeg publishes with, and the one the studio panel joins with. */
export const ENCODER = 'studio-encoder';
export const PANEL = 'studio-panel';
const LISTENER_COOKIE = 'radio-listener';
const STUDIO_COOKIE = 'radio-studio';
const STUDIO_SECONDS = 12 * 3600;
const file = (path) => fileURLToPath(new URL(path, import.meta.url));

// purpleume:excerpt start
// Every token of the station's room says maxResolution 'audio': the room is
// audio-only, nobody can send video into it, and minutes are billed as audio.
const AUDIO = 'audio';

/** Listeners hear the station and may send a request to the studio panel. */
export const LISTENER_GRANTS = { publish: false, subscribe: true, message: true };
/** FFmpeg sends one audio track over WHIP and receives nothing. */
export const ENCODER_GRANTS = { publish: true, subscribe: false, sources: ['microphone'], message: false };
/** The studio panel only reads requests. */
export const PANEL_GRANTS = { publish: false, subscribe: false, message: true };

/** The tokens, for the station's room only, with identities the server chose. */
export function stationTokens(signer, room) {
  return {
    listener: (identity) => signer.mint({ room, identity, ttl: 600, maxResolution: AUDIO, grants: LISTENER_GRANTS }),
    // WHIP checks the token on its POST only; studio.mjs asks for a new one
    // before every session, so 10 minutes is enough.
    encoder: () => signer.mint({ room, identity: ENCODER, name: 'Studio', ttl: 600, maxResolution: AUDIO, grants: ENCODER_GRANTS }),
    panel: () => signer.mint({ room, identity: PANEL, name: 'Studio panel', ttl: 600, maxResolution: AUDIO, grants: PANEL_GRANTS }),
  };
}
// purpleume:excerpt end

/**
 * @param {object} config
 * @param {string} config.apiSecret        PURPLEUME_API_SECRET
 * @param {string} config.studioPasscode   STUDIO_PASSCODE, at least 12 characters
 * @param {string} [config.room]           STATION_ROOM
 * @param {string} [config.stationName]    STATION_NAME
 * @param {boolean} [config.trustProxy]    TRUST_PROXY=1 behind Render's or Railway's proxy
 * @param {object} [config.rest]           the REST client (tests pass a fake)
 */
export function createApp(config) {
  const room = config.room || 'station';
  const stationName = config.stationName || 'purpleUMe Radio';
  const passcode = config.studioPasscode ?? '';
  // Tokens are signed locally, without a request to purpleUMe.
  const signer = config.apiSecret ? new AccessToken({ apiSecret: config.apiSecret }) : null;
  const tokens = signer ? stationTokens(signer, room) : null;
  const rest = config.rest ?? (config.apiSecret ? new PurpleumeClient({ apiSecret: config.apiSecret }) : null);
  let nowPlaying = '';

  const app = express();
  app.disable('x-powered-by');
  // With a proxy in front, req.ip and req.secure come from its X-Forwarded-* headers.
  if (config.trustProxy) app.set('trust proxy', 1);

  app.get('/healthz', (_req, res) => res.type('text').send('ok'));

  app.use(express.json({ limit: '4kb' }));
  app.use('/api', (_req, res, next) => {
    res.set('cache-control', 'no-store');
    if (!signer) return res.status(500).json({ error: 'Set PURPLEUME_API_SECRET on the server' });
    if (passcode.length < 12) return res.status(500).json({ error: 'Set STUDIO_PASSCODE to at least 12 characters' });
    next();
  });
  const limit = (windowMs, max) =>
    rateLimit({ windowMs, limit: max, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'too many requests, slow down' } });
  app.use('/api', limit(60_000, config.limitPerMinute ?? 120));

  const sign = (purpose, value) => createHmac('sha256', passcode).update(`${purpose}\n${value}`).digest('base64url');

  // ---- Listeners ----

  app.get('/api/station', (_req, res) => res.json({ name: stationName, nowPlaying }));

  // POST /api/listen: a listener token. The identity is kept in a signed
  // cookie, so getToken gets the same identity back after a reconnect.
  app.post('/api/listen', limit(60_000, config.listenLimit ?? 20), (req, res) => {
    const m = cookie(req, LISTENER_COOKIE).match(/^(listener-[0-9a-f-]{36})\.([\w-]+)$/);
    const identity = m && same(m[2], sign('listener', m[1])) ? m[1] : `listener-${randomUUID()}`;
    res.cookie(LISTENER_COOKIE, `${identity}.${sign('listener', identity)}`, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 86_400_000, path: '/' });
    res.json({ token: tokens.listener(identity), nowPlaying });
  });

  // ---- The studio: the panel's cookie, or the passcode as a bearer token for scripts ----

  const isStudio = (req) => {
    const bearer = (req.get('authorization') ?? '').match(/^Bearer (.+)$/);
    if (bearer) return same(bearer[1], passcode);
    const m = cookie(req, STUDIO_COOKIE).match(/^(\d+)\.([\w-]+)$/);
    return !!m && Number(m[1]) * 1000 > Date.now() && same(m[2], sign('studio', m[1]));
  };
  function requireStudio(req, res, next) {
    if (!isStudio(req)) return res.status(401).json({ error: 'sign in first' });
    next();
  }
  // Refused studio requests (a wrong bearer passcode from a script) count
  // against a limit of their own, so the passcode cannot be guessed by trying.
  app.use('/api/studio', rateLimit({ windowMs: 600_000, limit: config.signInLimit ?? 10, skipSuccessfulRequests: true, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'too many requests, slow down' } }));

  app.get('/api/studio/session', (req, res) => res.json({ signedIn: isStudio(req) }));
  app.post('/api/studio/session', (req, res) => {
    if (!same(req.body?.passcode, passcode)) return res.status(401).json({ error: 'wrong passcode' });
    const exp = Math.floor(Date.now() / 1000) + STUDIO_SECONDS;
    res.cookie(STUDIO_COOKIE, `${exp}.${sign('studio', String(exp))}`, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: STUDIO_SECONDS * 1000, path: '/' });
    res.json({ signedIn: true });
  });
  app.delete('/api/studio/session', (_req, res) => {
    res.clearCookie(STUDIO_COOKIE, { path: '/' });
    res.status(204).end();
  });

  // POST /api/studio/whip: the token and URL FFmpeg publishes with (studio.mjs).
  app.post('/api/studio/whip', requireStudio, (_req, res) => res.json({ token: tokens.encoder(), whipUrl: WHIP_URL }));

  // POST /api/studio/token: the panel's token, to read requests.
  app.post('/api/studio/token', requireStudio, (_req, res) => res.json({ token: tokens.panel() }));

  // POST /api/studio/nowplaying {"title"}: from the panel, or from playout
  // software with the bearer passcode. Sent to everyone in the room.
  app.post('/api/studio/nowplaying', requireStudio, async (req, res) => {
    const title = cleanTitle(req.body?.title);
    nowPlaying = title;
    let sent = true;
    try {
      await rest.rooms.sendMessage(room, { topic: 'nowplaying', payload: JSON.stringify({ title }) });
    } catch (err) {
      // not_found: nobody is in the room yet. New listeners get the title with their token.
      if (err?.code !== 'not_found') throw err;
      sent = false;
    }
    res.json({ nowPlaying, sent });
  });

  // GET /api/studio/listeners: how many listen now, and whether FFmpeg is on air.
  app.get('/api/studio/listeners', requireStudio, async (_req, res) => {
    let listeners = 0;
    let onAir = false;
    try {
      for await (const p of rest.participants.listAll(room)) {
        if (p.identity.startsWith('listener-')) listeners++;
        if (p.identity === ENCODER) onAir = true;
      }
    } catch (err) {
      if (err?.code !== 'not_found') throw err; // not_found: the room is not open
    }
    res.json({ listeners, onAir });
  });

  // ---- Pages ----

  app.get('/studio', (_req, res) => res.sendFile(file('public/studio.html')));
  app.use(express.static(file('public/')));
  // The browser SDK is one ES module without imports: served as it is, no bundler.
  app.get('/rtc.js', (_req, res) => res.sendFile(file('node_modules/@purpleume/rtc/dist/index.js')));
  app.use((_req, res) => res.status(404).json({ error: 'not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(err.status ?? 500).json({ error: err.status ? err.message : 'internal error' });
  });
  return app;
}

/** A track title: control characters removed, at most 200 characters. */
export function cleanTitle(value) {
  if (typeof value !== 'string') return '';
  return [...value.normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim()].slice(0, 200).join('');
}

/** Compares digests, so that the time taken says nothing about the value. */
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

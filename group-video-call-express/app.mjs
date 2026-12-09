// The Express app: meeting links, the lobby's name, tokens and the pages.
// server.mjs starts it; the tests build it with made-up settings.
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { AccessToken } from '@purpleume/server';
import express from 'express';

import { cleanName, newMeetingId, roomOf, samePasscode, seal, SESSION_SECONDS, unseal } from './meetings.mjs';

/** Seconds a token can be used to join. People already in the meeting stay connected. */
export const TOKEN_TTL = 600;
// Written out: a token without grants allows everything. Screen share needs
// 'screen' in sources; nobody here sends messages.
export const GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false };

const COOKIE = 'group-video-call-express';
const file = (path) => fileURLToPath(new URL(path, import.meta.url));

/**
 * @param {object} config
 * @param {string} config.apiSecret     PURPLEUME_API_SECRET
 * @param {string} config.hostPasscode  HOST_PASSCODE, 12 characters or more
 * @param {boolean} [config.trustProxy] TRUST_PROXY=1 behind Render's or Railway's proxy
 */
export function createApp(config) {
  const secret = config.apiSecret;
  // Tokens are signed locally, without a request to purpleUMe.
  const signer = secret ? new AccessToken({ apiSecret: secret }) : null;

  const app = express();
  app.disable('x-powered-by');
  // With a proxy in front, req.secure comes from its X-Forwarded-Proto header.
  if (config.trustProxy) app.set('trust proxy', 1);

  app.get('/healthz', (_req, res) => res.type('text').send('ok'));

  app.use(express.json({ limit: '4kb' }));
  app.use('/api', (_req, res, next) => {
    res.set('cache-control', 'no-store');
    if (!signer) return res.status(500).json({ error: 'Set PURPLEUME_API_SECRET on the server (see .env.example).' });
    next();
  });

  // POST /api/meetings { passcode }: a new meeting link. The passcode stands
  // in for your sign-in: in your app, signed-in users create meetings.
  app.post('/api/meetings', (req, res) => {
    if ((config.hostPasscode ?? '').length < 12) return res.status(500).json({ error: 'Set HOST_PASSCODE to at least 12 characters (see .env.example).' });
    if (!samePasscode(req.body?.passcode, config.hostPasscode)) return res.status(403).json({ error: 'wrong passcode' });
    const id = newMeetingId(secret);
    res.json({ id, path: `/m/${id}` });
  });

  // POST /api/meetings/:id/join { name }: anyone with the link enters a name.
  // The server makes the identity and keeps it, with the meeting, in a signed
  // cookie: the same person after a reload, and nobody can pick someone else's.
  app.post('/api/meetings/:id/join', (req, res) => {
    const meeting = req.params.id;
    if (!roomOf(secret, meeting)) return res.status(404).json({ error: 'no such meeting' });
    const name = cleanName(req.body?.name);
    if (!name) return res.status(400).json({ error: 'enter your name' });
    const attendee = { meeting, identity: `u-${randomUUID()}`, name };
    res.cookie(COOKIE, seal(secret, attendee), { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: SESSION_SECONDS * 1000, path: '/' });
    res.status(204).end();
  });

  // purpleume:excerpt start
  // POST /api/meetings/:id/token: a token for the meeting's room, for the
  // person who entered their name for this meeting. The browser calls it to
  // join, and again (getToken) when a reconnect needs a fresh token.
  app.post('/api/meetings/:id/token', (req, res) => {
    const meeting = req.params.id;
    const room = roomOf(secret, meeting);
    if (!room) return res.status(404).json({ error: 'no such meeting' });
    const attendee = unseal(secret, cookie(req, COOKIE));
    if (!attendee) return res.status(401).json({ error: 'enter your name first' });
    // A cookie from another meeting does not open this one.
    if (attendee.meeting !== meeting) return res.status(403).json({ error: 'enter your name for this meeting' });

    const token = signer.mint({
      // Both from the server: the room from the signed meeting id, the
      // identity and the name from the signed cookie.
      room,
      identity: attendee.identity,
      name: attendee.name,
      ttl: TOKEN_TTL,
      grants: GRANTS,
    });
    res.json({ token });
  });
  // purpleume:excerpt end

  // /m/:id, the meeting link. An id this server did not make is a 404; the
  // token route checks it again, since that check is the one that matters.
  app.get('/m/:id', (req, res) => {
    if (!secret || !roomOf(secret, req.params.id)) return res.status(404).type('text').send('No such meeting.');
    res.sendFile(file('public/meeting.html'));
  });

  app.use(express.static(file('public/')));
  // The browser SDK is one ES module without imports: served as it is, no bundler.
  app.get('/rtc.js', (_req, res) => res.sendFile(file('node_modules/@purpleume/rtc/dist/index.js')));
  app.use((_req, res) => res.status(404).json({ error: 'not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    // A body that is not JSON, or too large: the client's mistake.
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'send a small JSON body' });
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });
  return app;
}

function cookie(req, name) {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

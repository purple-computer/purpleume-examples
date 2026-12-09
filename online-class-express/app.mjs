// The Express app: starting and joining a class, tokens, allowing a student to
// speak, ending the class. server.mjs starts it; the tests build it with a
// made-up secret and a fake REST client.
import { createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';
import express from 'express';
import { rateLimit } from 'express-rate-limit';

import { CLASS_SECONDS, Classes, TEACHER_IDENTITY, cleanName, isClassCode } from './classes.mjs';

/** Seconds a token can be used to join; people already in the class stay connected. */
export const TOKEN_TTL = 600;
const COOKIE = 'online-class-session';

/**
 * @param {object} config
 * @param {string} config.apiSecret        PURPLEUME_API_SECRET
 * @param {string} config.teacherPasscode  TEACHER_PASSCODE, at least 8 characters
 * @param {boolean} [config.trustProxy]    TRUST_PROXY=1 behind Render's or Railway's proxy
 * @param {object} [config.rest]           the REST client (tests pass a fake)
 * @param {Classes} [config.classes]
 * @param {number} [config.limitPerMinute]  requests per IP address and minute on /api
 */
export function createApp(config) {
  const classes = config.classes ?? new Classes();
  // Tokens are signed locally, without a request to purpleUMe.
  const signer = config.apiSecret ? new AccessToken({ apiSecret: config.apiSecret }) : null;
  const rest = config.rest ?? (config.apiSecret ? new PurpleumeClient({ apiSecret: config.apiSecret }) : null);
  setInterval(() => classes.sweep(), 60_000).unref();

  const app = express();
  app.disable('x-powered-by');
  // With a proxy in front, req.ip and req.secure come from its X-Forwarded-* headers.
  if (config.trustProxy) app.set('trust proxy', 1);

  app.get('/healthz', (_req, res) => res.type('text').send('ok'));

  app.use(express.json({ limit: '4kb' }));
  app.use('/api', (_req, res, next) => {
    res.set('cache-control', 'no-store');
    if (!signer) return res.status(500).json({ error: 'Set PURPLEUME_API_SECRET on the server' });
    if ((config.teacherPasscode ?? '').length < 8) return res.status(500).json({ error: 'Set TEACHER_PASSCODE to at least 8 characters' });
    next();
  });
  const limit = (windowMs, max) =>
    rateLimit({ windowMs, limit: max, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'too many requests, slow down' } });
  // A brake on scripts: requests per IP address and minute.
  app.use('/api', limit(60_000, config.limitPerMinute ?? 120));

  // The session behind the cookie, or null. The cookie is a random id; the
  // session itself stays on the server.
  const sessionOf = (req) => classes.session(cookie(req, COOKIE));
  function startSession(req, res, session) {
    const id = classes.startSession(session);
    res.cookie(COOKIE, id, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: CLASS_SECONDS * 1000, path: '/' });
  }
  function endSession(req, res) {
    classes.endSession(cookie(req, COOKIE));
    res.clearCookie(COOKIE, { path: '/' });
  }
  // Only the teacher of the class gets past this.
  function teacherOnly(req, res, next) {
    const session = sessionOf(req);
    if (session?.role !== 'teacher') return res.status(403).json({ error: 'teachers only' });
    req.session = session;
    next();
  }

  // POST /api/teacher { passcode }: the passcode stands in for your sign-in.
  // The server makes the class code and the room name. Few tries per IP
  // address, so the passcode cannot be guessed by trying.
  app.post('/api/teacher', limit(600_000, config.teacherLimit ?? 10), (req, res) => {
    if (!same(req.body?.passcode, config.teacherPasscode)) return res.status(401).json({ error: 'wrong passcode' });
    const code = classes.create();
    startSession(req, res, { role: 'teacher', code, identity: TEACHER_IDENTITY });
    res.json({ code });
  });

  // POST /api/join { code, name }: a student joins with the class code. The
  // server makes their identity and looks up the room.
  app.post('/api/join', (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
    const name = cleanName(req.body?.name);
    if (!name) return res.status(400).json({ error: 'enter your name' });
    if (!isClassCode(code) || !classes.get(code)) return res.status(404).json({ error: 'no class with this code' });
    startSession(req, res, { role: 'student', code, identity: classes.addStudent(code), name });
    res.json({ code });
  });

  // GET /api/me: who the visitor is in which class, so that a reload goes back
  // into the class. A student page also asks after it may have missed a message.
  app.get('/api/me', (req, res) => {
    const session = sessionOf(req);
    if (!session) return res.json({ role: null });
    if (!classes.get(session.code)) return res.json({ role: null, ended: true });
    if (session.role === 'teacher') return res.json({ role: 'teacher', code: session.code });
    res.json({ role: 'student', code: session.code, name: session.name, allowed: classes.isAllowed(session.code, session.identity) });
  });

  // purpleume:excerpt start
  // POST /api/token: a token for the visitor's class. The room and the
  // identity come from the session; whether a student may publish comes from
  // the class, where only the teacher can change it. The page asks again to
  // join after Allow to speak, and the SDK asks (getToken) when it reconnects.
  app.post('/api/token', (req, res) => {
    const session = sessionOf(req);
    if (!session) return res.status(404).json({ error: 'not in a class' });
    const info = classes.get(session.code);
    if (!info) return res.status(410).json({ error: 'the class has ended' });

    const teacher = session.role === 'teacher';
    const allowed = teacher || classes.isAllowed(session.code, session.identity);
    const token = signer.mint({
      room: info.room,
      identity: session.identity,
      name: teacher ? 'Teacher' : session.name,
      metadata: JSON.stringify({ role: session.role }),
      ttl: TOKEN_TTL,
      // Written out: a token without grants allows everything. A student who
      // is not allowed to speak watches, listens and chats; publishing is refused.
      grants: allowed
        ? { publish: true, subscribe: true, sources: teacher ? ['camera', 'microphone', 'screen'] : ['camera', 'microphone'], message: true }
        : { publish: false, subscribe: true, sources: [], message: true },
      // Moderate this participant's video, whatever the project's default is.
      moderation: true,
    });
    res.json({ token });
  });
  // purpleume:excerpt end

  // POST /api/speak { identity, allowed }: the teacher lets a student speak, or
  // stops them. Grants are fixed for the connection a token opens, so the
  // server records the decision and tells the student's page, which joins
  // again with a new token.
  app.post('/api/speak', teacherOnly, async (req, res) => {
    const { code } = req.session;
    const identity = req.body?.identity;
    const allowed = req.body?.allowed === true;
    if (typeof identity !== 'string' || !classes.isStudent(code, identity)) return res.status(404).json({ error: 'no such student in this class' });
    const info = classes.get(code);
    classes.setAllowed(code, identity, allowed);

    // Stopping does not wait for the student's page: from now on the room
    // forwards nothing this identity publishes. Allowing again lifts that first.
    const muted = await ignoreAbsent(() => rest.participants.mute(info.room, identity, { muted: !allowed, sources: ['camera', 'microphone'] }));
    // Sent by the server, so it arrives without `from`: the student's page
    // trusts only such messages on this topic.
    const delivered = await ignoreAbsent(() =>
      rest.rooms.sendMessage(info.room, { topic: 'speak', payload: JSON.stringify({ allowed }), to: [identity] }),
    );
    res.json({ allowed, delivered: delivered && muted });
  });

  // POST /api/end: the teacher ends the class. The code goes first, so that
  // nobody gets a new token, then the room is closed, which disconnects everyone.
  app.post('/api/end', teacherOnly, async (req, res) => {
    const info = classes.get(req.session.code);
    classes.end(req.session.code);
    if (info) await ignoreAbsent(() => rest.rooms.close(info.room));
    endSession(req, res);
    res.status(204).end();
  });

  // POST /api/leave: a student leaves. To come back they join again with the code.
  app.post('/api/leave', (req, res) => {
    endSession(req, res);
    res.status(204).end();
  });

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

/** Runs a REST call; false when the student (or the room) is not there right now. */
async function ignoreAbsent(call) {
  try {
    await call();
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.code === 'not_found') return false;
    throw err;
  }
}

/** Compares digests in constant time, so the answer time says nothing about the passcode. */
function same(given, expected) {
  if (typeof given !== 'string' || !expected) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

function cookie(req, name) {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

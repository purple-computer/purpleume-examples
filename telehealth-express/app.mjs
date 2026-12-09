// The Express app: the clinician's lobby, the patient's link and waiting room
// (Server-Sent Events), admitting, tokens, ending a visit, and the purpleUMe
// webhook. server.mjs starts it; the tests build it with made-up secrets and a
// fake REST client.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { AccessToken, PurpleumeClient, verifyWebhook, WebhookSignatureError } from '@purpleume/server';
import express from 'express';
import { rateLimit } from 'express-rate-limit';

import { Visits, cleanName, lobbyView } from './visits.mjs';

const CLINICIAN_COOKIE = 'telehealth-clinician';
const PATIENT_COOKIE = 'telehealth-patient';
const SESSION_SECONDS = 12 * 3600;
/** A comment line on every open event stream this often, so that proxies keep it open. */
export const HEARTBEAT_MS = 20_000;
const file = (path) => fileURLToPath(new URL(path, import.meta.url));

/**
 * @param {object} config
 * @param {string} config.apiSecret          PURPLEUME_API_SECRET
 * @param {string} config.clinicianPasscode  CLINICIAN_PASSCODE, at least 12 characters
 * @param {string} [config.webhookSecret]    PURPLEUME_WEBHOOK_SECRET
 * @param {boolean} [config.trustProxy]      TRUST_PROXY=1 behind Render's or Railway's proxy
 * @param {object} [config.rest]             the REST client (tests pass a fake)
 * @param {Visits} [config.visits]
 */
export function createApp(config) {
  const visits = config.visits ?? new Visits();
  const passcode = config.clinicianPasscode ?? '';
  // Tokens are signed locally, without a request to purpleUMe.
  const signer = config.apiSecret ? new AccessToken({ apiSecret: config.apiSecret }) : null;
  const rest = config.rest ?? (config.apiSecret ? new PurpleumeClient({ apiSecret: config.apiSecret }) : null);
  setInterval(() => visits.sweep(), 60_000).unref();

  // ---- Event streams: the open responses, kept in this process ----

  const patientStreams = new Map(); // visit id -> Set of responses
  const clinicianStreams = new Set();
  const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  function toPatient(visitId, event, data) {
    for (const res of patientStreams.get(visitId) ?? []) send(res, event, data);
  }
  function lobbyChanged() {
    const list = visits.list().map(lobbyView);
    for (const res of clinicianStreams) send(res, 'visits', list);
  }
  function openStream(req, res) {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      // nginx and some platforms buffer responses unless told not to.
      'x-accel-buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    const beat = setInterval(() => res.write(': keep-alive\n\n'), config.heartbeatMs ?? HEARTBEAT_MS);
    req.on('close', () => clearInterval(beat));
  }

  const app = express();
  app.disable('x-powered-by');
  // With a proxy in front, req.ip and req.secure come from its X-Forwarded-* headers.
  if (config.trustProxy) app.set('trust proxy', 1);

  app.get('/healthz', (_req, res) => res.type('text').send('ok'));

  // The webhook route comes before express.json(): the signature covers the
  // exact bytes, so it reads the raw body and parses it only after the check.
  const seen = new Set();
  app.post('/webhooks/purpleume', express.raw({ type: '*/*', limit: '256kb' }), (req, res) => {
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

    const visit = visits.byRoom(event.data?.room?.name);
    if (visit) {
      // The times the visit really started and ended, as purpleUMe saw them.
      const at = event.created * 1000;
      if (event.type === 'room.started') visit.startedAt ??= at;
      if (event.type === 'room.finished') visit.finishedAt = at;
      if (event.type === 'participant.left' && event.data.participant?.identity === 'patient') visit.patientLeftAt = at;
      if (event.type === 'participant.joined' && event.data.participant?.identity === 'patient') visit.patientLeftAt = null;
      lobbyChanged();
    }
    res.status(204).end();
  });

  app.use(express.json({ limit: '4kb' }));
  app.use('/api', (_req, res, next) => {
    res.set('cache-control', 'no-store');
    if (!signer) return res.status(500).json({ error: 'Set PURPLEUME_API_SECRET on the server' });
    if (passcode.length < 12) return res.status(500).json({ error: 'Set CLINICIAN_PASSCODE to at least 12 characters' });
    next();
  });
  const limit = (windowMs, max) =>
    rateLimit({ windowMs, limit: max, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'too many requests, slow down' } });
  app.use('/api', limit(60_000, config.limitPerMinute ?? 120));

  /** A token for one side of a visit. The room and the identity come from the server. */
  const mint = (visit, identity, name) =>
    signer.mint({
      room: visit.room,
      identity, // two people per room: "clinician" and "patient"
      name,
      ttl: 600, // seconds to join; people already in the visit stay connected
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true },
    });

  // ---- The clinician: a mock sign-in with one passcode ----

  const sign = (value) => createHmac('sha256', passcode).update(`telehealth clinician\n${value}`).digest('base64url');
  const isClinician = (req) => {
    const m = cookie(req, CLINICIAN_COOKIE).match(/^(\d+)\.([\w-]+)$/);
    return !!m && Number(m[1]) * 1000 > Date.now() && same(m[2], sign(m[1]));
  };
  // The role check in front of every clinic route.
  function requireClinician(req, res, next) {
    if (!isClinician(req)) return res.status(401).json({ error: 'sign in first' });
    next();
  }
  function visitParam(req, res, next) {
    req.visit = visits.get(req.params.id);
    if (!req.visit) return res.status(404).json({ error: 'no such visit' });
    next();
  }

  app.get('/api/clinic/session', (req, res) => res.json({ signedIn: isClinician(req) }));
  // Few tries per address, so the passcode cannot be guessed by trying.
  app.post('/api/clinic/session', limit(600_000, config.signInLimit ?? 10), (req, res) => {
    if (!same(req.body?.passcode, passcode)) return res.status(401).json({ error: 'wrong passcode' });
    const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
    res.cookie(CLINICIAN_COOKIE, `${exp}.${sign(String(exp))}`, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: SESSION_SECONDS * 1000, path: '/' });
    res.json({ signedIn: true });
  });
  app.delete('/api/clinic/session', (_req, res) => {
    res.clearCookie(CLINICIAN_COOKIE, { path: '/' });
    res.status(204).end();
  });

  // POST /api/clinic/visits {"patientName"}: a visit and the link to send the patient.
  app.post('/api/clinic/visits', requireClinician, (req, res) => {
    const patientName = cleanName(req.body?.patientName);
    if (!patientName) return res.status(400).json({ error: "enter the patient's name" });
    const { visit, key } = visits.create(patientName);
    lobbyChanged();
    res.status(201).json({ id: visit.id, link: `${req.protocol}://${req.get('host')}/v/${key}` });
  });

  // GET /api/clinic/events: the lobby as an event stream; every change sends the whole list.
  app.get('/api/clinic/events', requireClinician, (req, res) => {
    openStream(req, res);
    clinicianStreams.add(res);
    req.on('close', () => clinicianStreams.delete(res));
    send(res, 'visits', visits.list().map(lobbyView));
  });

  // purpleume:excerpt start
  // POST /api/clinic/visits/:id/admit: the waiting room is this app's state,
  // not a room. The patient's token is minted only now, and goes down the
  // event stream the waiting page holds open; their page joins at once.
  app.post('/api/clinic/visits/:id/admit', requireClinician, visitParam, (req, res) => {
    const visit = req.visit;
    if (!patientStreams.get(visit.id)?.size || !visits.admit(visit)) return res.status(409).json({ error: 'the patient is not in the waiting room' });
    toPatient(visit.id, 'admitted', { token: mint(visit, 'patient', visit.patientName) });
    lobbyChanged();
    res.json({ token: mint(visit, 'clinician', 'Clinician') });
  });

  // POST /api/visit/token: a new token for an admitted patient (getToken, when
  // the SDK reconnects). It checks the session and the visit again.
  app.post('/api/visit/token', (req, res) => {
    const visit = visits.ofPatient(cookie(req, PATIENT_COOKIE));
    if (visit?.state !== 'admitted') return res.status(403).json({ error: 'not admitted' });
    res.json({ token: mint(visit, 'patient', visit.patientName) });
  });
  // purpleume:excerpt end

  // POST /api/clinic/visits/:id/token: the clinician's token for a visit in progress (and getToken).
  app.post('/api/clinic/visits/:id/token', requireClinician, visitParam, (req, res) => {
    if (req.visit.state !== 'admitted') return res.status(409).json({ error: 'the visit is not in progress' });
    res.json({ token: mint(req.visit, 'clinician', 'Clinician') });
  });

  // POST /api/clinic/visits/:id/end: the visit is over. The patient's page is
  // told, and the room is closed, which disconnects both sides.
  app.post('/api/clinic/visits/:id/end', requireClinician, visitParam, async (req, res) => {
    const visit = req.visit;
    visits.finish(visit);
    toPatient(visit.id, 'ended', {});
    lobbyChanged();
    try {
      await rest.rooms.close(visit.room);
    } catch (err) {
      // not_found: nobody was in the room.
      if (err?.code !== 'not_found') throw err;
    }
    res.status(204).end();
  });

  // ---- The patient ----

  // GET /v/:key: the link from the clinician. It starts a patient session
  // (replacing any earlier one) and sends the browser on to /visit, so the key
  // does not stay in the address bar.
  app.get('/v/:key', limit(600_000, 30), (req, res) => {
    const session = visits.openLink(req.params.key);
    if (!session) return res.status(404).sendFile(file('public/gone.html'));
    res.cookie(PATIENT_COOKIE, session, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: SESSION_SECONDS * 1000, path: '/' });
    res.redirect(303, '/visit');
  });

  // GET /api/visit: the patient's visit, for the check-in page.
  app.get('/api/visit', (req, res) => {
    const visit = visits.ofPatient(cookie(req, PATIENT_COOKIE));
    if (!visit) return res.status(404).json({ error: 'no visit' });
    res.json({ patientName: visit.patientName, state: visit.state });
  });

  // GET /api/visit/events: the waiting room. While this stream is open the
  // patient is waiting; it carries the token when the clinician admits them.
  app.get('/api/visit/events', (req, res) => {
    const visit = visits.ofPatient(cookie(req, PATIENT_COOKIE));
    if (!visit) return res.status(404).json({ error: 'no visit' });
    openStream(req, res);
    if (!patientStreams.has(visit.id)) patientStreams.set(visit.id, new Set());
    patientStreams.get(visit.id).add(res);
    if (visits.wait(visit)) lobbyChanged();
    req.on('close', () => {
      const set = patientStreams.get(visit.id);
      set?.delete(res);
      if (set?.size === 0 && visits.stopWaiting(visit)) lobbyChanged();
    });
    // After a reconnect of the stream: the state as it is now.
    if (visit.state === 'admitted') send(res, 'admitted', { token: mint(visit, 'patient', visit.patientName) });
    else if (visit.state === 'finished') send(res, 'ended', {});
    else send(res, 'waiting', {});
  });

  // ---- Pages ----

  app.get('/clinic', (_req, res) => res.sendFile(file('public/clinic.html')));
  app.get('/visit', (_req, res) => res.sendFile(file('public/visit.html')));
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

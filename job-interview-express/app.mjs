// The Express app: interviewer sign-in, scheduling, tokens, consent,
// scorecards, the recorder and purpleUMe's webhook. server.mjs starts it; the
// tests build it with made-up settings, a fake REST client and a fake fetch.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { AccessToken, ApiError, PurpleumeClient, verifyWebhook, WebhookSignatureError } from '@purpleume/server';
import express from 'express';

import { cleanScorecard, cleanText, CRITERIA, Interviews, newInterview, summary } from './interviews.mjs';
import { RECORDER_IDENTITY } from './public/panel.js';

export const COOKIE = 'job-interview-session';
const SESSION_SECONDS = 12 * 3600;
/** Seconds a token can be used to join; the SDK asks for a new one when it reconnects. */
export const TOKEN_TTL = 600;

// Written out: a token without grants allows everything. The candidate talks
// and is seen but sends no messages; panel chat is for interviewers.
export const CANDIDATE_GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false };
export const INTERVIEWER_GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true };

const page = (name) => fileURLToPath(new URL(`public/${name}`, import.meta.url));

/**
 * @param {object} config
 * @param {string} config.apiSecret            PURPLEUME_API_SECRET
 * @param {string} config.passcode             INTERVIEWER_PASSCODE, 12 or more characters
 * @param {string} [config.webhookSecret]      PURPLEUME_WEBHOOK_SECRET
 * @param {string} [config.recorderUrl]        RECORDER_URL
 * @param {string} [config.recorderSecret]     RECORDER_SECRET, 16 or more characters
 * @param {boolean} [config.trustProxy]        TRUST_PROXY=1 behind Render's or Railway's proxy
 * @param {{ participants: { remove: Function } }} [config.rest]  the REST client (tests pass a fake)
 * @param {typeof fetch} [config.fetch]        how the recorder is called (tests pass a fake)
 * @param {Interviews} [config.interviews]
 */
export function createApp(config) {
  const interviews = config.interviews ?? new Interviews();
  const fetchImpl = config.fetch ?? fetch;
  // Tokens are signed locally, without a request to purpleUMe.
  const signer = config.apiSecret ? new AccessToken({ apiSecret: config.apiSecret }) : null;
  const rest = config.rest ?? (config.apiSecret ? new PurpleumeClient({ apiSecret: config.apiSecret }) : null);
  const recorderReady = Boolean(config.recorderUrl && (config.recorderSecret ?? '').length >= 16);

  // Keys of this app's own, derived from the API key secret: the session
  // cookie and the candidate's link.
  const mac = (kind, ...parts) => createHmac('sha256', config.apiSecret).update(['job-interview', kind, ...parts].join('\n')).digest('base64url');
  const candidateKey = (interview) => mac('candidate', interview.id);
  const isCandidateKey = (interview, given) => typeof given === 'string' && same(given, candidateKey(interview));

  /** The signed-in interviewer, from the signed cookie, or null. */
  function interviewerOf(req) {
    const m = cookie(req, COOKIE).match(/^(interviewer-[0-9a-f-]{36})\.([\w-]+)\.(\d+)\.([\w-]{43})$/);
    if (!m || !config.apiSecret || Number(m[3]) * 1000 < Date.now()) return null;
    if (!same(m[4], mac('session', `${m[1]}.${m[2]}.${m[3]}`))) return null;
    return { id: m[1], name: Buffer.from(m[2], 'base64url').toString() };
  }

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.get('/healthz', (_req, res) => res.type('text').send('ok'));

  // The webhook route comes before express.json(): the signature covers the
  // exact bytes, so it reads the raw body and parses it only after the check.
  app.post('/api/webhooks/purpleume', express.raw({ type: '*/*', limit: '256kb' }), (req, res) => {
    if (!config.webhookSecret) {
      console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
      return res.status(500).json({ error: 'webhooks are not set up' });
    }
    let event;
    try {
      event = verifyWebhook(req.body, req.get('purpleume-signature'), config.webhookSecret);
    } catch (err) {
      if (err instanceof WebhookSignatureError) return res.status(400).json({ error: 'invalid signature' });
      throw err;
    }
    // Deliveries can repeat with the same id: each is applied once.
    if (!interviews.firstDelivery(event.id)) return res.json({ note: 'duplicate' });
    let note = 'ignored';
    const interview = interviews.ofRoom(event.data?.room?.name);
    if (interview && event.type === 'room.finished') {
      // Everyone has left: the interview is over. The recorder, if it was in
      // the room, closes its files and reports to /api/recordings.
      interview.finishedAt = event.created * 1000;
      note = 'finished';
    } else if (interview && event.type === 'participant.joined' && event.data.participant?.identity === RECORDER_IDENTITY) {
      if (interview.recording.state === 'starting') interview.recording.state = 'recording';
      note = 'recorder joined';
    }
    res.json({ note });
  });

  app.use(express.json({ limit: '16kb' }));

  // POST /api/recordings {room, files, error?}: the recorder reports that it
  // left the room and closed its files. Only the recorder has the secret.
  app.post('/api/recordings', (req, res) => {
    if (!recorderReady || !same(req.get('authorization') ?? '', `Bearer ${config.recorderSecret}`)) return res.status(401).json({ error: 'unauthorized' });
    const report = parseReport(req.body);
    if (!report) return res.status(400).json({ error: 'room and files' });
    const interview = interviews.ofRoom(report.room);
    if (!interview) return res.status(404).json({ error: 'no such interview' });
    const state = report.error && report.files.length === 0 ? 'failed' : 'done';
    interview.recording = { state, files: report.files, ...(report.error ? { error: report.error } : {}) };
    res.json({ ok: true });
  });

  app.use('/api', (_req, res, next) => {
    res.set('cache-control', 'no-store');
    if (!signer) return res.status(500).json({ error: 'Set PURPLEUME_API_SECRET on the server (see .env.example).' });
    next();
  });

  // A stand-in for your sign-in: a name and the shared INTERVIEWER_PASSCODE
  // give a signed cookie with an identity made here.
  app.post('/api/session', (req, res) => {
    const want = config.passcode ?? '';
    if (want.length < 12) return res.status(500).json({ error: 'Set INTERVIEWER_PASSCODE (12 or more characters, see .env.example).' });
    const name = cleanText(req.body?.name, 60);
    if (!name) return res.status(400).json({ error: 'name: 1 to 60 characters' });
    const given = req.body?.passcode;
    if (typeof given !== 'string' || !same(mac('pass', given), mac('pass', want))) return res.status(403).json({ error: 'wrong passcode' });
    const until = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
    const body = `interviewer-${randomUUID()}.${Buffer.from(name).toString('base64url')}.${until}`;
    res.cookie(COOKIE, `${body}.${mac('session', body)}`, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: SESSION_SECONDS * 1000, path: '/' });
    res.json({ name });
  });
  app.get('/api/session', (req, res) => {
    const me = interviewerOf(req);
    if (!me) return res.status(401).json({ error: 'sign in first' });
    res.json(me);
  });
  app.delete('/api/session', (_req, res) => {
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  // The interviewer routes below need the session.
  const panel = (req, res, next) => {
    req.interviewer = interviewerOf(req);
    if (!req.interviewer) return res.status(401).json({ error: 'sign in first' });
    next();
  };
  const found = (req, res, next) => {
    req.interview = interviews.get(req.params.id);
    if (!req.interview) return res.status(404).json({ error: 'no such interview' });
    next();
  };

  app.get('/api/interviews', panel, (_req, res) => {
    res.json(interviews.list().map((i) => ({ id: i.id, candidateName: i.candidateName, position: i.position, consentAt: i.consentAt, finishedAt: i.finishedAt })));
  });

  // POST /api/interviews {candidateName, position}: the answer carries the
  // candidate's link. The key in it is an HMAC, not stored anywhere.
  app.post('/api/interviews', panel, (req, res) => {
    const candidateName = cleanText(req.body?.candidateName, 80);
    const position = cleanText(req.body?.position, 80);
    if (!candidateName || !position) return res.status(400).json({ error: 'candidate name and position: 1 to 80 characters' });
    const interview = interviews.add(newInterview(candidateName, position));
    res.json({ id: interview.id, candidateLink: `/i/${interview.id}#k=${candidateKey(interview)}` });
  });

  // GET /api/interviews/:id: what the interviewer page shows and polls.
  app.get('/api/interviews/:id', panel, found, (req, res) => {
    const i = req.interview;
    res.json({
      me: req.interviewer,
      candidateName: i.candidateName,
      position: i.position,
      consentAt: i.consentAt,
      recording: i.recording,
      finishedAt: i.finishedAt,
      criteria: CRITERIA,
      card: i.scorecards[req.interviewer.id] ?? null,
      recorderReady,
    });
  });

  // GET /api/interviews/:id/summary: every interviewer's scores and notes.
  app.get('/api/interviews/:id/summary', panel, found, (req, res) => {
    const i = req.interview;
    res.json({ candidateName: i.candidateName, position: i.position, room: i.room, consentAt: i.consentAt, finishedAt: i.finishedAt, recording: i.recording, criteria: CRITERIA, totals: summary(i), cards: Object.values(i.scorecards) });
  });

  // purpleume:excerpt start
  // POST /api/interviews/:id/token {key?}: a token for the interview's room.
  // Signed in: an interviewer. With the key of the candidate's link: the
  // candidate. The page asks again on every reconnect (getToken).
  app.post('/api/interviews/:id/token', found, (req, res) => {
    const interview = req.interview;
    if (interview.finishedAt) return res.status(410).json({ error: 'this interview has ended' });
    const interviewer = interviewerOf(req);
    const isCandidate = !interviewer && isCandidateKey(interview, req.body?.key);
    if (!interviewer && !isCandidate) return res.status(403).json({ error: 'sign in, or open the link you were sent' });

    const identity = isCandidate ? `candidate-${interview.id}` : interviewer.id;
    const token = signer.mint({
      room: interview.room, // from the record, never from the browser
      identity,
      name: isCandidate ? interview.candidateName : interviewer.name,
      metadata: JSON.stringify({ role: isCandidate ? 'candidate' : 'interviewer' }),
      ttl: TOKEN_TTL,
      // Interviewers get panel chat (message: true). The candidate cannot
      // send, and panel lines go with `to` the interviewers, never to them.
      grants: isCandidate ? CANDIDATE_GRANTS : INTERVIEWER_GRANTS,
    });
    res.json({ token, identity, role: isCandidate ? 'candidate' : 'interviewer' });
  });
  // purpleume:excerpt end

  // POST /api/interviews/:id/consent {key, consent: true}: the candidate
  // agrees to be recorded. Stored with the time; recording starts only after.
  app.post('/api/interviews/:id/consent', (req, res) => {
    const interview = interviews.get(req.params.id);
    if (!interview || !isCandidateKey(interview, req.body?.key)) return res.status(404).json({ error: 'no such interview' });
    if (req.body?.consent !== true) return res.status(400).json({ error: 'consent: true' });
    interview.consentAt ??= Date.now();
    res.json({ ok: true });
  });

  // PUT /api/interviews/:id/scorecard {scores, notes}: the signed-in
  // interviewer's own scorecard. The candidate has no route that reads it.
  app.put('/api/interviews/:id/scorecard', panel, found, (req, res) => {
    const card = cleanScorecard(req.body, req.interviewer.name);
    if (!card) return res.status(400).json({ error: 'scores: 1 to 5 for known criteria; notes: up to 5,000 characters' });
    req.interview.scorecards[req.interviewer.id] = card;
    res.json({ savedAt: card.updatedAt });
  });

  // POST /api/interviews/:id/record: ask the Go recorder to join the room.
  // Refused until the candidate's consent is stored.
  app.post('/api/interviews/:id/record', panel, found, async (req, res) => {
    const interview = req.interview;
    if (!recorderReady) return res.status(500).json({ error: 'Set RECORDER_URL and RECORDER_SECRET (16 or more characters) to record (see the README).' });
    if (!interview.consentAt) return res.status(409).json({ error: 'the candidate has not agreed to be recorded' });
    if (interview.recording.state === 'starting' || interview.recording.state === 'recording') return res.json({ state: interview.recording.state });
    interview.recording = { state: 'starting', files: [] };
    try {
      const answer = await fetchImpl(`${config.recorderUrl.replace(/\/$/, '')}/record`, {
        method: 'POST',
        headers: { authorization: `Bearer ${config.recorderSecret}`, 'content-type': 'application/json' },
        body: JSON.stringify({ room: interview.room }),
        signal: AbortSignal.timeout(10_000),
      });
      // 409: it is already recording this room.
      if (!answer.ok && answer.status !== 409) throw new Error(`the recorder answered ${answer.status}: ${await answer.text()}`);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      interview.recording = { state: 'failed', files: [], error };
      return res.status(502).json({ error: `the recorder did not start: ${error}` });
    }
    res.json({ state: 'starting' });
  });

  // POST /api/interviews/:id/remove {identity}: disconnect someone who joined
  // the wrong interview. Without a ban: the candidate may come back.
  app.post('/api/interviews/:id/remove', panel, found, async (req, res) => {
    const identity = req.body?.identity;
    if (typeof identity !== 'string' || !/^[\w.:@-]{1,128}$/.test(identity) || identity === req.interviewer.id || identity === RECORDER_IDENTITY) {
      return res.status(400).json({ error: 'identity: someone else in the room' });
    }
    try {
      await rest.participants.remove(req.interview.room, identity);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'not_found') return res.status(404).json({ error: 'not in the room' });
      throw err;
    }
    res.json({ removed: identity });
  });

  // The pages. The interviewer pages need the session; the candidate page
  // reads the key after # in the browser, so it never reaches the server.
  const signedInPage = (file) => (req, res) => (interviewerOf(req) ? res.sendFile(page(file)) : res.redirect('/'));
  app.get('/interview/:id', signedInPage('interview.html'));
  app.get('/interview/:id/summary', signedInPage('summary.html'));
  app.get('/i/:id', (_req, res) => res.sendFile(page('candidate.html')));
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

/** The recorder's report, checked: its room and plain file names. */
export function parseReport(body) {
  if (typeof body !== 'object' || body === null) return null;
  const { room, files, error } = body;
  if (typeof room !== 'string' || !/^interview-[0-9a-f]{10}$/.test(room)) return null;
  if (!Array.isArray(files) || files.length > 100 || !files.every((f) => typeof f === 'string' && /^[\w.@-]{1,200}$/.test(f))) return null;
  return { room, files, ...(typeof error === 'string' && error ? { error: error.slice(0, 500) } : {}) };
}

function same(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function cookie(req, name) {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

// The site server: camera tokens for the site gateway (behind GATEWAY_KEY),
// tokens per role for people (inspector, client, site lead, each behind its
// passcode), the inspection log fed by webhooks and notes, and the page.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { BodyTooLargeError, readRawBody, verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';

// The WHIP endpoint of the region in the token. During the beta: global.
export const WHIP_URL = 'https://global.rtc.purpleume.com/whip';
/** A pole camera publishes its picture only and receives nothing. */
export const CAMERA_GRANTS = { publish: true, subscribe: false, sources: ['camera'], message: false };
/** What each role may do. Inspectors talk, the site lead shows the phone's camera, clients only watch. */
export const ROLE_GRANTS = {
  inspector: { publish: true, subscribe: true, sources: ['microphone'], message: false },
  lead: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  client: { publish: false, subscribe: true, sources: [], message: false },
};
export const CAMERA_TTL = 12 * 3600; // a working day; the gateway asks again on every start of FFmpeg
const LIMIT = 30; // attempts per IP address per minute
const LOG_SIZE = 500;

/** Compares two strings in constant time (hashing makes the lengths equal). */
export function same(given, want) {
  if (!want) return false;
  const a = createHmac('sha256', 'passcode').update(String(given ?? '')).digest();
  const b = createHmac('sha256', 'passcode').update(want).digest();
  return timingSafeEqual(a, b);
}

/**
 * @param {object} c
 * @param {import('@purpleume/server').AccessToken | null} c.signer
 * @param {string} c.apiSecret
 * @param {string} c.webhookSecret
 * @param {string} c.room          the site's room
 * @param {string[]} c.cameras     the camera names the gateway may publish
 * @param {string} c.gatewayKey
 * @param {{ inspector: string, lead: string, client: string }} c.passcodes
 * @param {boolean} [c.trustProxy]
 */
export function createHandler(c) {
  const ready = Boolean(c.signer) && [c.gatewayKey, c.passcodes.inspector, c.passcodes.lead, c.passcodes.client].every((s) => (s ?? '').length >= 12);
  /** The inspection log: who joined and left, and notes typed during visits. Newest last. */
  const log = [];
  const addLog = (entry) => {
    log.push({ at: new Date().toISOString(), ...entry });
    if (log.length > LOG_SIZE) log.shift();
  };
  const seenEvents = new Set();

  const hits = new Map();
  const allow = (ip, now = Date.now()) => {
    if (hits.size > 10_000) hits.clear();
    const h = hits.get(ip);
    if (!h || h.until <= now) {
      hits.set(ip, { count: 1, until: now + 60_000 });
      return true;
    }
    return ++h.count <= LIMIT;
  };

  // People keep their identity when the SDK reconnects: the first answer
  // carries a "seat" (identity + HMAC), which only this server can make.
  const seatMac = (identity) => createHmac('sha256', c.apiSecret).update(`site seat\n${c.room}\n${identity}`).digest('base64url');
  const identityOf = (role, seat) => {
    if (typeof seat !== 'string') return null;
    const dot = seat.lastIndexOf('.');
    const identity = seat.slice(0, dot);
    if (dot < 0 || !new RegExp(`^${role}-[0-9a-f]{12}$`).test(identity)) return null;
    const got = Buffer.from(seat.slice(dot + 1));
    const want = Buffer.from(seatMac(identity));
    return got.length === want.length && timingSafeEqual(got, want) ? identity : null;
  };
  const bearer = (req) => (req.headers.authorization ?? '').replace(/^Bearer /, '');

  // POST /webhooks/purpleume: the signature covers the exact bytes sent, so
  // the raw body is checked before it is parsed. Joins and leaves of the site
  // room go into the inspection log, once per event id.
  async function webhook(req) {
    let event;
    try {
      event = verifyWebhookRequest(await readRawBody(req), req.headers, c.webhookSecret);
    } catch (err) {
      if (err instanceof BodyTooLargeError) return [413, { error: 'too large' }];
      if (err instanceof WebhookSignatureError) return [400, { error: 'invalid signature' }];
      throw err;
    }
    if (seenEvents.has(event.id)) return [200, { duplicate: true }];
    seenEvents.add(event.id);
    if (seenEvents.size > 5_000) seenEvents.delete(seenEvents.values().next().value);
    if ((event.type === 'participant.joined' || event.type === 'participant.left') && event.data.room.name === c.room) {
      const { identity, name } = event.data.participant;
      addLog({ kind: event.type === 'participant.joined' ? 'joined' : 'left', identity, name: name ?? identity, reason: event.data.reason });
    }
    return [200, { ok: true }];
  }

  async function api(method, path, req, body, ip) {
    if (!ready) return [500, { error: 'Set PURPLEUME_API_SECRET, GATEWAY_KEY and the three passcodes (12 characters or more) on the server' }];
    if (!allow(ip)) return [429, { error: 'too many attempts, wait a minute' }];

    // The site gateway: one token per camera and start of FFmpeg.
    if (method === 'POST' && path === '/api/camera-token') {
      if (!same(bearer(req), c.gatewayKey)) return [401, { error: 'wrong gateway key' }];
      const camera = body?.camera;
      if (!c.cameras.includes(camera)) return [403, { error: 'camera: not one of CAMERAS' }];
      const token = c.signer.mint({ room: c.room, identity: `cam-${camera}`, name: camera, ttl: CAMERA_TTL, grants: CAMERA_GRANTS });
      return [200, { token, whipUrl: WHIP_URL }];
    }

    // People: the passcode decides the role, the role decides the grants.
    if (method === 'POST' && path === '/api/token') {
      const role = body?.role;
      if (!Object.hasOwn(ROLE_GRANTS, role)) return [400, { error: 'role: inspector, lead or client' }];
      if (!same(body?.passcode, c.passcodes[role])) return [401, { error: 'wrong passcode' }];
      const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
      if (!name) return [400, { error: 'enter your name' }];
      const kept = body?.seat == null ? null : identityOf(role, body.seat);
      if (body?.seat != null && !kept) return [400, { error: 'seat: not for this site and role' }];
      const identity = kept ?? `${role}-${randomBytes(6).toString('hex')}`;
      const token = c.signer.mint({ room: c.room, identity, name, ttl: 600, metadata: JSON.stringify({ role }), grants: ROLE_GRANTS[role] });
      return [200, { token, seat: `${identity}.${seatMac(identity)}`, cameras: c.cameras.map((n) => `cam-${n}`) }];
    }

    // The inspection log and notes: inspectors only.
    if (!same(bearer(req), c.passcodes.inspector)) return [401, { error: 'wrong passcode' }];
    if (method === 'GET' && path === '/api/log') return [200, { log }];
    if (method === 'POST' && path === '/api/notes') {
      const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 500) : '';
      const by = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : 'inspector';
      if (!text) return [400, { error: 'empty note' }];
      addLog({ kind: 'note', name: by, text });
      return [200, { ok: true }];
    }
    return [404, { error: 'not found' }];
  }

  return async function handle(req, res) {
    const send = (status, type, data) => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
      res.end(data);
    };
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (path === '/healthz') return send(200, 'text/plain', 'ok');
      if (req.method === 'GET' && path === '/') return send(200, 'text/html; charset=utf-8', await readFile(new URL('public/index.html', import.meta.url)));
      if (req.method === 'POST' && path === '/webhooks/purpleume') {
        if (!c.webhookSecret) return send(500, 'application/json', '{"error":"Set PURPLEUME_WEBHOOK_SECRET"}');
        const [status, data] = await webhook(req);
        return send(status, 'application/json', JSON.stringify(data));
      }
      if (!path.startsWith('/api/')) return send(404, 'application/json', '{"error":"not found"}');
      let body = null;
      if (req.method === 'POST') {
        let raw = '';
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 4096) return send(413, 'application/json', '{"error":"body too large"}');
        }
        try {
          body = JSON.parse(raw || 'null');
        } catch {
          return send(400, 'application/json', '{"error":"send JSON"}');
        }
      }
      const forwarded = c.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '';
      const ip = forwarded || (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
      const [status, data] = await api(req.method, path, req, body, ip);
      send(status, 'application/json', JSON.stringify(data));
    } catch (err) {
      console.error(err);
      send(500, 'application/json', '{"error":"internal error"}');
    }
  };
}

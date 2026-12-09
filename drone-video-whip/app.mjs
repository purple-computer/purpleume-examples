// The operations server: the relay's token (behind RELAY_KEY), tokens for the
// remote team (TEAM_PASSCODE) and the pilot (PILOT_PASSCODE), and the two
// pages. server.mjs starts it.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// The WHIP endpoint of the region in the token. During the beta: global.
export const WHIP_URL = 'https://global.rtc.purpleume.com/whip';
export const PILOT_IDENTITY = 'pilot';
/** The relay publishes the drone's picture only and receives nothing. */
export const RELAY_GRANTS = { publish: true, subscribe: false, sources: ['camera'], message: false };
/** The remote team watches with cameras off and talks to the pilot. */
export const TEAM_GRANTS = { publish: true, subscribe: true, sources: ['microphone'], message: false };
/** The pilot talks and sends flight notes (position, altitude) as messages. */
export const PILOT_GRANTS = { publish: true, subscribe: true, sources: ['microphone'], message: true };
/** A mission day; relay.mjs asks again after every landing. */
export const RELAY_TTL = 6 * 3600;
const LIMIT = 20; // attempts per IP address per minute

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
 * @param {string} c.room       the mission room
 * @param {string} c.aircraft   the drone's identity in the room, e.g. drone-alpha
 * @param {string} c.relayKey
 * @param {string} c.teamPasscode
 * @param {string} c.pilotPasscode
 * @param {boolean} [c.trustProxy]
 */
export function createHandler(c) {
  const ready = Boolean(c.signer) && [c.relayKey, c.teamPasscode, c.pilotPasscode].every((s) => (s ?? '').length >= 12);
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
  const seatMac = (identity) => createHmac('sha256', c.apiSecret).update(`mission seat\n${c.room}\n${identity}`).digest('base64url');
  const identityOf = (seat) => {
    if (typeof seat !== 'string') return null;
    const dot = seat.lastIndexOf('.');
    const identity = seat.slice(0, dot);
    if (dot < 0 || !/^team-[0-9a-f]{12}$/.test(identity)) return null;
    const got = Buffer.from(seat.slice(dot + 1));
    const want = Buffer.from(seatMac(identity));
    return got.length === want.length && timingSafeEqual(got, want) ? identity : null;
  };
  const cleanName = (s) => (typeof s === 'string' ? s.trim().slice(0, 40) : '');

  async function api(method, path, req, body, ip) {
    if (!ready) return [500, { error: 'Set PURPLEUME_API_SECRET, RELAY_KEY, TEAM_PASSCODE and PILOT_PASSCODE (12 characters or more) on the server' }];
    if (method !== 'POST') return [405, { error: 'use POST' }];
    if (!allow(ip)) return [429, { error: 'too many attempts, wait a minute' }];

    if (path === '/api/relay-token') {
      if (!same((req.headers.authorization ?? '').replace(/^Bearer /, ''), c.relayKey)) return [401, { error: 'wrong relay key' }];
      const token = c.signer.mint({ room: c.room, identity: c.aircraft, name: c.aircraft, ttl: RELAY_TTL, grants: RELAY_GRANTS });
      return [200, { token, whipUrl: WHIP_URL }];
    }

    if (path === '/api/team-token') {
      if (!same(body?.passcode, c.teamPasscode)) return [401, { error: 'wrong passcode' }];
      const name = cleanName(body?.name);
      if (!name) return [400, { error: 'enter your name' }];
      const kept = body?.seat == null ? null : identityOf(body.seat);
      if (body?.seat != null && !kept) return [400, { error: 'seat: not for this mission' }];
      const identity = kept ?? `team-${randomBytes(6).toString('hex')}`;
      const token = c.signer.mint({ room: c.room, identity, name, ttl: 600, grants: TEAM_GRANTS });
      return [200, { token, seat: `${identity}.${seatMac(identity)}`, aircraft: c.aircraft, pilot: PILOT_IDENTITY }];
    }

    if (path === '/api/pilot-token') {
      if (!same(body?.passcode, c.pilotPasscode)) return [401, { error: 'wrong passcode' }];
      // One pilot per mission: a second pilot page replaces the first.
      const token = c.signer.mint({ room: c.room, identity: PILOT_IDENTITY, name: 'Pilot', ttl: 600, grants: PILOT_GRANTS });
      return [200, { token }];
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
      if (req.method === 'GET' && (path === '/' || path === '/pilot')) {
        const file = path === '/' ? 'team.html' : 'pilot.html';
        return send(200, 'text/html; charset=utf-8', await readFile(new URL(`public/${file}`, import.meta.url)));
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

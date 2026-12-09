// The wall server: a token per captured machine (each behind its own key in
// MACHINE_KEYS), watch-only tokens for operators (behind OPERATOR_PASSCODE),
// and the wall page. server.mjs starts it.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// The WHIP endpoint of the region in the token. During the beta: global.
export const WHIP_URL = 'https://global.rtc.purpleume.com/whip';
/** A captured machine publishes one picture (WHIP's video is the camera source) and receives nothing. */
export const MACHINE_GRANTS = { publish: true, subscribe: false, sources: ['camera'], message: false };
/** Operators watch the wall. */
export const OPERATOR_GRANTS = { publish: false, subscribe: true, sources: [], message: false };
/** The picture height and the constant bitrate for each room class, within its camera limit. */
export const CLASSES = { '720p': { height: 720, bitrate: '1500k' }, '1080p': { height: 1080, bitrate: '3000k' } };
export const MACHINE_TTL = 12 * 3600; // capture.mjs asks again on every start of FFmpeg
const LIMIT = 30; // attempts per IP address per minute

/** Compares two strings in constant time (hashing makes the lengths equal). */
export function same(given, want) {
  if (!want) return false;
  const a = createHash('sha256').update(String(given ?? '')).digest();
  const b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}

/** MACHINE_KEYS="build-01=key1,lobby-kiosk=key2" -> Map { 'build-01' => 'key1', ... }. Short keys are dropped. */
export function parseMachineKeys(text) {
  const keys = new Map();
  for (const pair of (text ?? '').split(',')) {
    const i = pair.indexOf('=');
    const id = pair.slice(0, i).trim();
    const key = pair.slice(i + 1).trim();
    if (i > 0 && /^[a-z0-9][a-z0-9-]{0,30}$/.test(id) && key.length >= 16) keys.set(id, key);
  }
  return keys;
}

/**
 * @param {object} c
 * @param {import('@purpleume/server').AccessToken | null} c.signer
 * @param {string} c.room                the wall room
 * @param {Map<string, string>} c.machines   machine id -> key
 * @param {string} c.operatorPasscode
 * @param {'720p' | '1080p'} [c.maxResolution]  1080p needs the Business plan
 * @param {boolean} [c.trustProxy]
 */
export function createHandler(c) {
  const maxResolution = c.maxResolution ?? '720p';
  const ready = Boolean(c.signer) && c.machines.size > 0 && (c.operatorPasscode ?? '').length >= 12 && Object.hasOwn(CLASSES, maxResolution);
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

  async function api(method, path, req, body, ip) {
    if (!ready) return [500, { error: 'Set PURPLEUME_API_SECRET, MACHINE_KEYS (keys of 16 characters or more), OPERATOR_PASSCODE (12 or more) and MAX_RESOLUTION 720p or 1080p on the server' }];
    if (method !== 'POST') return [405, { error: 'use POST' }];
    if (!allow(ip)) return [429, { error: 'too many attempts, wait a minute' }];

    // A captured machine: its own key, its own identity. Every token of the
    // room carries the same maxResolution, which the first participant fixes.
    if (path === '/api/machine-token') {
      const machine = body?.machine;
      const key = typeof machine === 'string' ? c.machines.get(machine) : undefined;
      if (!key || !same((req.headers.authorization ?? '').replace(/^Bearer /, ''), key)) return [401, { error: 'unknown machine or wrong key' }];
      const token = c.signer.mint({ room: c.room, identity: `screen-${machine}`, name: machine, ttl: MACHINE_TTL, maxResolution, grants: MACHINE_GRANTS });
      return [200, { token, whipUrl: WHIP_URL, ...CLASSES[maxResolution] }];
    }

    if (path === '/api/operator-token') {
      if (!same(body?.passcode, c.operatorPasscode)) return [401, { error: 'wrong passcode' }];
      const identity = `operator-${randomBytes(6).toString('hex')}`;
      const token = c.signer.mint({ room: c.room, identity, name: 'Operator', ttl: 600, maxResolution, grants: OPERATOR_GRANTS });
      return [200, { token, machines: [...c.machines.keys()].map((m) => `screen-${m}`) }];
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

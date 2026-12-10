// The match server: watch-only tokens for viewers (behind EVENT_PASSCODE, a
// stand-in for a ticket), the list of angles, and the viewer page.
// server.mjs starts it.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';

/** Viewers watch and choose; they send nothing. */
export const VIEWER_GRANTS = { publish: false, subscribe: true, sources: [], message: false };
const LIMIT = 30; // attempts per IP address per minute

/** Compares two strings in constant time (hashing makes the lengths equal). */
export function same(given, want) {
  if (!want) return false;
  const a = createHash('sha256').update(String(given ?? '')).digest();
  const b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}

/**
 * @param {object} c
 * @param {import('@purpleume/server').AccessToken | null} c.signer
 * @param {string} c.room
 * @param {Array<{ id: string, identity: string, label: string }>} c.angles
 * @param {string} c.soundAngle          the id of the angle viewers hear
 * @param {string} c.eventPasscode
 * @param {'720p' | '1080p'} [c.maxResolution]
 * @param {boolean} [c.trustProxy]
 */
export function createHandler(c) {
  const maxResolution = c.maxResolution ?? '720p';
  const sound = c.angles.find((a) => a.id === c.soundAngle);
  const ready = Boolean(c.signer) && c.angles.length > 0 && Boolean(sound) && (c.eventPasscode ?? '').length >= 8 && ['720p', '1080p'].includes(maxResolution);
  const angles = c.angles.map(({ identity, label }) => ({ identity, label }));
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

  async function api(method, path, body, ip) {
    if (!ready) return [500, { error: 'Set PURPLEUME_API_SECRET, ANGLES, SOUND_ANGLE (one of ANGLES), EVENT_PASSCODE (8 characters or more) and MAX_RESOLUTION 720p or 1080p on the server' }];
    if (method !== 'POST') return [405, { error: 'use POST' }];
    if (!allow(ip)) return [429, { error: 'too many attempts, wait a minute' }];
    if (path === '/api/viewer-token') {
      if (!same(body?.passcode, c.eventPasscode)) return [401, { error: 'wrong code' }];
      const identity = `fan-${randomBytes(6).toString('hex')}`;
      const token = c.signer.mint({ room: c.room, identity, name: 'Viewer', ttl: 600, maxResolution, grants: VIEWER_GRANTS });
      return [200, { token, angles, sound: sound.identity }];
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
      const [status, data] = await api(req.method, path, body, ip);
      send(status, 'application/json', JSON.stringify(data));
    } catch (err) {
      console.error(err);
      send(500, 'application/json', '{"error":"internal error"}');
    }
  };
}

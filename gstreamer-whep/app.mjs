// The token server: a watch-only token per screen (each behind its own key in
// SCREEN_KEYS) with the WHEP address that plays the stage, a publish token for
// the camera page (behind CAMERA_PASSCODE), and the camera page.
// server.mjs starts it.
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// The WHEP endpoint of the region in the token. During the beta: global.
export const WHEP_URL = 'https://global.rtc.purpleume.com/whep';
/** A screen only watches; publish: false keeps its token from being used to send. */
export const SCREEN_GRANTS = { publish: false, subscribe: true, sources: [], message: false };
/** The camera page sends a camera and a microphone and receives nothing. */
export const CAMERA_GRANTS = { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false };
// play.mjs asks for a token on every start of the pipeline, and the token is
// checked only when a session starts: a short lifetime is enough.
export const SCREEN_TTL = 600;
const LIMIT = 30; // attempts per IP address per minute

/** Compares two strings in constant time (hashing makes the lengths equal). */
export function same(given, want) {
  if (!want) return false;
  const a = createHash('sha256').update(String(given ?? '')).digest();
  const b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}

/** SCREEN_KEYS="lobby=key1,cafeteria=key2" -> Map { 'lobby' => 'key1', ... }. Short keys are dropped. */
export function parseScreenKeys(text) {
  const keys = new Map();
  for (const pair of (text ?? '').split(',')) {
    const i = pair.indexOf('=');
    const id = pair.slice(0, i).trim();
    const key = pair.slice(i + 1).trim();
    if (i > 0 && /^[a-z0-9][a-z0-9-]{0,30}$/.test(id) && key.length >= 16) keys.set(id, key);
  }
  return keys;
}

/** The WHEP address that plays only the stage's camera and microphone. */
export function whepUrlFor(stage) {
  const url = new URL(WHEP_URL);
  url.searchParams.set('identity', stage);
  url.searchParams.append('source', 'camera');
  url.searchParams.append('source', 'microphone');
  return url.href;
}

/**
 * @param {object} c
 * @param {import('@purpleume/server').AccessToken | null} c.signer
 * @param {string} c.room                    the room the screens play
 * @param {string} c.stage                   the identity the screens show
 * @param {Map<string, string>} c.screens    screen id -> key
 * @param {string} c.cameraPasscode
 * @param {boolean} [c.trustProxy]
 */
export function createHandler(c) {
  const ready = Boolean(c.signer) && c.screens.size > 0 && (c.cameraPasscode ?? '').length >= 12 && /^[A-Za-z0-9_.:-]{1,64}$/.test(c.stage ?? '');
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
    if (!ready) return [500, { error: 'Set PURPLEUME_API_SECRET, SCREEN_KEYS (keys of 16 characters or more), CAMERA_PASSCODE (12 or more) and STAGE_IDENTITY on the server' }];
    if (method !== 'POST') return [405, { error: 'use POST' }];
    if (!allow(ip)) return [429, { error: 'too many attempts, wait a minute' }];

    // A screen: its own key, its own identity (one WHEP session per identity).
    if (path === '/api/screen-token') {
      const screen = body?.screen;
      const key = typeof screen === 'string' ? c.screens.get(screen) : undefined;
      if (!key || !same((req.headers.authorization ?? '').replace(/^Bearer /, ''), key)) return [401, { error: 'unknown screen or wrong key' }];
      const token = c.signer.mint({ room: c.room, identity: `screen-${screen}`, name: screen, ttl: SCREEN_TTL, grants: SCREEN_GRANTS });
      return [200, { token, whepUrl: whepUrlFor(c.stage) }];
    }

    // The camera page publishes as the stage. A second camera page with the
    // same identity replaces the first.
    if (path === '/api/camera-token') {
      if (!same(body?.passcode, c.cameraPasscode)) return [401, { error: 'wrong passcode' }];
      const token = c.signer.mint({ room: c.room, identity: c.stage, name: 'Stage', ttl: 600, grants: CAMERA_GRANTS });
      return [200, { token, screens: [...c.screens.keys()].map((s) => `screen-${s}`) }];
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

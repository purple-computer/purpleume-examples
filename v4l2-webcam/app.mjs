// The token server: a publish token per webcam computer (each behind its own
// key in CAMERA_KEYS), watch-only tokens for the viewer page (behind
// VIEWER_PASSCODE), and the viewer page. server.mjs starts it.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// The WHIP endpoint of the region in the token. During the beta: global.
export const WHIP_URL = 'https://global.rtc.purpleume.com/whip';
/** A webcam publishes one camera and one microphone (WHIP's two tracks) and receives nothing. */
export const CAMERA_GRANTS = { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false };
/** The viewer page watches. */
export const VIEWER_GRANTS = { publish: false, subscribe: true, sources: [], message: false };
/** Picture size and video bitrate (kbit/s) for each room class, within its camera limit. */
export const CLASSES = {
  '720p': { width: 1280, height: 720, bitrate: 1500 },
  '1080p': { width: 1920, height: 1080, bitrate: 3000 },
};
export const CAMERA_TTL = 12 * 3600; // webcam.mjs asks again on every start of FFmpeg
const LIMIT = 30; // attempts per IP address per minute

/** Compares two strings in constant time (hashing makes the lengths equal). */
export function same(given, want) {
  if (!want) return false;
  const a = createHash('sha256').update(String(given ?? '')).digest();
  const b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}

/** CAMERA_KEYS="front-desk=key1,workshop=key2" -> Map { 'front-desk' => 'key1', ... }. Short keys are dropped. */
export function parseCameraKeys(text) {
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
 * @param {string} c.room                    the room the webcams publish into
 * @param {Map<string, string>} c.cameras    camera id -> key
 * @param {string} c.viewerPasscode
 * @param {'720p' | '1080p'} [c.maxResolution]  1080p needs the Business plan
 * @param {boolean} [c.trustProxy]
 */
export function createHandler(c) {
  const maxResolution = c.maxResolution ?? '720p';
  const ready = Boolean(c.signer) && c.cameras.size > 0 && (c.viewerPasscode ?? '').length >= 12 && Object.hasOwn(CLASSES, maxResolution);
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
    if (!ready) return [500, { error: 'Set PURPLEUME_API_SECRET, CAMERA_KEYS (keys of 16 characters or more), VIEWER_PASSCODE (12 or more) and MAX_RESOLUTION 720p or 1080p on the server' }];
    if (method !== 'POST') return [405, { error: 'use POST' }];
    if (!allow(ip)) return [429, { error: 'too many attempts, wait a minute' }];

    // A webcam: its own key, its own identity. Every token of the room carries
    // the same maxResolution, which the first participant fixes.
    if (path === '/api/camera-token') {
      const camera = body?.camera;
      const key = typeof camera === 'string' ? c.cameras.get(camera) : undefined;
      if (!key || !same((req.headers.authorization ?? '').replace(/^Bearer /, ''), key)) return [401, { error: 'unknown camera or wrong key' }];
      const token = c.signer.mint({ room: c.room, identity: `webcam-${camera}`, name: camera, ttl: CAMERA_TTL, maxResolution, grants: CAMERA_GRANTS });
      return [200, { token, whipUrl: WHIP_URL, ...CLASSES[maxResolution] }];
    }

    if (path === '/api/viewer-token') {
      if (!same(body?.passcode, c.viewerPasscode)) return [401, { error: 'wrong passcode' }];
      const identity = `viewer-${randomBytes(6).toString('hex')}`;
      const token = c.signer.mint({ room: c.room, identity, name: 'Viewer', ttl: 600, maxResolution, grants: VIEWER_GRANTS });
      return [200, { token, cameras: [...c.cameras.keys()].map((d) => `webcam-${d}`) }];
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

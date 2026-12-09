// The site server: tokens for the camera gateway (behind GATEWAY_KEY) and for
// viewers (VIEWER_PASSCODE), and the viewer page. server.mjs starts it;
// gateway.mjs runs FFmpeg next to the cameras.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// The WHIP endpoint of the region in the token. During the beta: global.
export const WHIP_URL = 'https://global.rtc.purpleume.com/whip';
/** A camera publishes its picture only and receives nothing. */
export const CAMERA_GRANTS = { publish: true, subscribe: false, sources: ['camera'], message: false };
/** A viewer only watches. */
export const VIEWER_GRANTS = { publish: false, subscribe: true, sources: [], message: false };
/** A camera keeps its WHIP session for hours; gateway.mjs asks again after every drop. */
export const CAMERA_TTL = 12 * 3600;
const CAMERA_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const LIMIT = 30; // attempts per IP address per minute

/** Compares two strings in constant time (hashing makes the lengths equal). */
export function same(given, want) {
  if (!want) return false;
  const a = createHmac('sha256', 'passcode').update(String(given ?? '')).digest();
  const b = createHmac('sha256', 'passcode').update(want).digest();
  return timingSafeEqual(a, b);
}

/** CAMERAS=front-door,parking: the ids of the site's cameras. */
export function parseCameraIds(list) {
  const ids = String(list ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const id of ids) if (!CAMERA_ID.test(id)) throw new Error(`CAMERAS: "${id}" is not a camera id (a-z 0-9 -, up to 40)`);
  return ids;
}

/**
 * @param {object} c
 * @param {import('@purpleume/server').AccessToken | null} c.signer
 * @param {string} c.room          the site's room
 * @param {string[]} c.cameras     camera ids; each publishes as cam-<id>
 * @param {string} c.gatewayKey
 * @param {string} c.viewerPasscode
 * @param {boolean} [c.trustProxy]
 */
export function createHandler(c) {
  const ready = Boolean(c.signer) && c.cameras.length > 0 && [c.gatewayKey, c.viewerPasscode].every((s) => (s ?? '').length >= 12);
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

  async function api(path, req, body, ip) {
    if (!ready) return [500, { error: 'Set PURPLEUME_API_SECRET, CAMERAS, GATEWAY_KEY and VIEWER_PASSCODE (12 characters or more) on the server' }];
    if (!allow(ip)) return [429, { error: 'too many attempts, wait a minute' }];

    if (path === '/api/camera-token') {
      // The gateway next to the cameras proves itself with GATEWAY_KEY. Each
      // camera is its own participant, cam-<id>, that may publish a camera
      // track and nothing else. The RTSP address stays on the gateway.
      if (!same((req.headers.authorization ?? '').replace(/^Bearer /, ''), c.gatewayKey)) return [401, { error: 'wrong gateway key' }];
      const camera = body?.camera;
      if (!c.cameras.includes(camera)) return [404, { error: 'no such camera on this site' }];
      const token = c.signer.mint({ room: c.room, identity: `cam-${camera}`, name: camera, ttl: CAMERA_TTL, grants: CAMERA_GRANTS });
      return [200, { token, whipUrl: WHIP_URL }];
    }

    if (path === '/api/viewer-token') {
      if (!same(body?.passcode, c.viewerPasscode)) return [401, { error: 'wrong passcode' }];
      const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
      if (!name) return [400, { error: 'enter your name' }];
      // Viewers watch only: they publish nothing and are not seen as speakers.
      const identity = `viewer-${randomBytes(6).toString('hex')}`;
      const token = c.signer.mint({ room: c.room, identity, name, ttl: 600, grants: VIEWER_GRANTS });
      return [200, { token, cameras: c.cameras.map((id) => ({ id, identity: `cam-${id}` })) }];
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
      if (req.method === 'GET' && path === '/') {
        return send(200, 'text/html; charset=utf-8', await readFile(new URL('public/index.html', import.meta.url)));
      }
      if (!path.startsWith('/api/')) return send(404, 'application/json', '{"error":"not found"}');
      if (req.method !== 'POST') return send(405, 'application/json', '{"error":"use POST"}');
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 4096) return send(413, 'application/json', '{"error":"body too large"}');
      }
      let body;
      try {
        body = JSON.parse(raw || 'null');
      } catch {
        return send(400, 'application/json', '{"error":"send JSON"}');
      }
      const forwarded = c.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '';
      const ip = forwarded || (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
      const [status, data] = await api(path, req, body, ip);
      send(status, 'application/json', JSON.stringify(data));
    } catch (err) {
      console.error(err);
      send(500, 'application/json', '{"error":"internal error"}');
    }
  };
}

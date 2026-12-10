// The production server: watch tokens for the director and for viewers (each
// behind a passcode), the program (which camera is on air), and the pages.
// server.mjs starts it.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';

/** The director watches every camera; viewers watch the program. Both receive the program message. */
export const WATCH_GRANTS = { publish: false, subscribe: true, sources: [], message: false };
export const PROGRAM_TOPIC = 'program';
const LIMIT = 60; // attempts per IP address per minute
const PAGES = { '/': 'public/index.html', '/director': 'public/director.html' };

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
 * @param {(room: string, message: { payload: string, topic: string }) => Promise<void>} c.sendMessage  REST: send a message to the room
 * @param {string} c.room
 * @param {Array<{ id: string, identity: string, label: string }>} c.cameras
 * @param {string} c.directorPasscode
 * @param {string} c.viewerPasscode
 * @param {'720p' | '1080p'} [c.maxResolution]
 * @param {boolean} [c.trustProxy]
 * @param {(msg: string) => void} [c.log]
 */
export function createHandler(c) {
  const maxResolution = c.maxResolution ?? '720p';
  const log = c.log ?? console.log;
  const ready = Boolean(c.signer) && c.cameras.length > 0 && (c.directorPasscode ?? '').length >= 12 && (c.viewerPasscode ?? '').length >= 12 && c.directorPasscode !== c.viewerPasscode && ['720p', '1080p'].includes(maxResolution);
  // On air when the server starts: the first camera. Kept in memory; a
  // restart of the server starts again with the first camera.
  let program = c.cameras[0]?.identity;
  const cameras = c.cameras.map(({ identity, label }) => ({ identity, label }));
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
  const watchToken = (prefix, name) =>
    c.signer.mint({ room: c.room, identity: `${prefix}-${randomBytes(6).toString('hex')}`, name, ttl: 600, maxResolution, grants: WATCH_GRANTS });

  async function api(method, path, body, ip) {
    if (!ready) return [500, { error: 'Set PURPLEUME_API_SECRET, CAMERAS, DIRECTOR_PASSCODE and VIEWER_PASSCODE (12 characters or more, not the same) and MAX_RESOLUTION 720p or 1080p on the server' }];
    if (method !== 'POST') return [405, { error: 'use POST' }];
    if (!allow(ip)) return [429, { error: 'too many attempts, wait a minute' }];

    if (path === '/api/viewer-token') {
      if (!same(body?.passcode, c.viewerPasscode)) return [401, { error: 'wrong passcode' }];
      return [200, { token: watchToken('viewer', 'Viewer'), program, cameras }];
    }

    if (path === '/api/director-token') {
      if (!same(body?.passcode, c.directorPasscode)) return [401, { error: 'wrong passcode' }];
      return [200, { token: watchToken('director', 'Director'), program, cameras }];
    }

    // Take a camera to air: remember it for viewers who join later, and tell
    // everyone in the room now with a message from the server.
    if (path === '/api/program') {
      if (!same(body?.passcode, c.directorPasscode)) return [401, { error: 'wrong passcode' }];
      const camera = cameras.find((cam) => cam.identity === body?.camera);
      if (!camera) return [400, { error: 'unknown camera' }];
      program = camera.identity;
      try {
        await c.sendMessage(c.room, { payload: JSON.stringify({ program }), topic: PROGRAM_TOPIC });
      } catch (err) {
        // not_found: nobody is in the room yet; they get the program with their token.
        if (err?.code !== 'not_found') log(`program message: ${err?.message ?? err}`);
      }
      return [200, { program }];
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
      if (req.method === 'GET' && Object.hasOwn(PAGES, path)) return send(200, 'text/html; charset=utf-8', await readFile(new URL(PAGES[path], import.meta.url)));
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

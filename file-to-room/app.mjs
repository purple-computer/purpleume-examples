// The HTTP side: the host panel's API (behind HOST_PASSCODE), viewer tokens
// (behind VIEWER_PASSCODE) and the two pages. server.mjs starts it.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

import { TEST_PATTERN } from './playout.mjs';

export const VIEWER_GRANTS = { publish: false, subscribe: true, sources: [], message: false };
export const MEDIA_EXT = /\.(mp4|m4v|mov|mkv|webm)$/i;
const LIMIT = 20; // passcode attempts per IP address per minute

/** Compares two strings in constant time (hashing makes the lengths equal). */
export function same(given, want) {
  if (!want) return false;
  const a = createHmac('sha256', 'passcode').update(String(given ?? '')).digest();
  const b = createHmac('sha256', 'passcode').update(want).digest();
  return timingSafeEqual(a, b);
}

/** The files the host may play: the test pattern and the video files directly in mediaDir. */
export async function library(mediaDir) {
  const names = await readdir(mediaDir).catch(() => []);
  return [TEST_PATTERN, ...names.filter((n) => MEDIA_EXT.test(n)).sort()];
}

/** The path of a library entry, or null for anything outside mediaDir. */
export function resolveSource(mediaDir, name) {
  if (name === TEST_PATTERN) return TEST_PATTERN;
  if (typeof name !== 'string' || !MEDIA_EXT.test(name) || name.includes('/') || name.includes('\\')) return null;
  const root = resolve(mediaDir);
  const full = resolve(join(root, name));
  return full.startsWith(root + sep) ? full : null;
}

/**
 * @param {object} c
 * @param {import('./playout.mjs').Playouts} c.playouts
 * @param {import('@purpleume/server').AccessToken | null} c.signer
 * @param {string} c.apiSecret
 * @param {string} c.hostPasscode
 * @param {string} c.viewerPasscode
 * @param {string[]} c.rooms
 * @param {string} c.mediaDir
 * @param {boolean} [c.trustProxy] take the client's address from X-Forwarded-For (behind Render's or Railway's proxy)
 */
export function createHandler(c) {
  const ready = Boolean(c.signer) && c.hostPasscode.length >= 12;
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

  // Viewers keep their identity when the SDK reconnects: the first answer
  // carries a "seat" (identity + HMAC), which only this server can make.
  const seatMac = (room, identity) => createHmac('sha256', c.apiSecret).update(`file-to-room seat\n${room}\n${identity}`).digest('base64url');
  const identityOf = (room, seat) => {
    if (typeof seat !== 'string') return null;
    const dot = seat.lastIndexOf('.');
    const identity = seat.slice(0, dot);
    if (dot < 0 || !/^viewer-[0-9a-f]{12}$/.test(identity)) return null;
    const got = Buffer.from(seat.slice(dot + 1));
    const want = Buffer.from(seatMac(room, identity));
    return got.length === want.length && timingSafeEqual(got, want) ? identity : null;
  };

  async function api(method, path, req, body, ip) {
    if (!ready) return [500, { error: 'Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more) on the server' }];

    if (method === 'POST' && path === '/api/viewer-token') {
      if (!allow(ip)) return [429, { error: 'too many attempts, wait a minute' }];
      if (!c.viewerPasscode || !same(body?.passcode, c.viewerPasscode)) return [401, { error: 'wrong passcode' }];
      const room = body?.room;
      if (!c.rooms.includes(room)) return [403, { error: 'no such room' }];
      const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
      const kept = body?.seat === undefined ? null : identityOf(room, body.seat);
      if (body?.seat !== undefined && !kept) return [400, { error: 'seat: not for this room' }];
      const identity = kept ?? `viewer-${randomBytes(6).toString('hex')}`;
      // Viewers watch only. Receiving messages needs no grant.
      const token = c.signer.mint({ room, identity, name: name || identity, ttl: 600, grants: VIEWER_GRANTS });
      return [200, { token, seat: `${identity}.${seatMac(room, identity)}` }];
    }

    // Everything else is the host panel's.
    const bearer = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    if (!allow(ip)) return [429, { error: 'too many attempts, wait a minute' }];
    if (!same(bearer, c.hostPasscode)) return [401, { error: 'wrong passcode' }];

    if (method === 'GET' && path === '/api/library') return [200, { rooms: c.rooms, sources: await library(c.mediaDir) }];
    if (method === 'GET' && path === '/api/playout') return [200, { playouts: c.playouts.status() }];
    if (method === 'POST' && path === '/api/playout/start') {
      if (!c.rooms.includes(body?.room)) return [403, { error: 'no such room' }];
      const input = resolveSource(c.mediaDir, body?.source);
      if (!input || !(await library(c.mediaDir)).includes(body.source)) return [400, { error: 'source: not in the library' }];
      const started = await c.playouts.start({ room: body.room, input, title: body.source, loop: body.loop === true });
      return [200, started];
    }
    if (method === 'POST' && path === '/api/playout/stop') {
      if (!c.rooms.includes(body?.room)) return [403, { error: 'no such room' }];
      return [200, { stopped: await c.playouts.stop(body.room) }];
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
      if (req.method === 'GET' && (path === '/' || path === '/host')) {
        const file = path === '/' ? 'index.html' : 'host.html';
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

// The class server: the classroom PC's token (behind CAMERA_KEY), student
// tokens (behind STUDENT_PASSCODE), the teacher's token and the server mute
// (behind TEACHER_PASSCODE), and the two pages. server.mjs starts it.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { ApiError } from '@purpleume/server';

// The WHIP endpoint of the region in the token. During the beta: global.
export const WHIP_URL = 'https://global.rtc.purpleume.com/whip';
export const CAMERA_IDENTITY = 'classroom-camera';
export const TEACHER_IDENTITY = 'teacher';
/** The classroom PC publishes one picture and one sound and receives nothing. */
export const CAMERA_GRANTS = { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false };
/** Students watch, send raise-hand messages, and publish their microphone when called on. */
export const STUDENT_GRANTS = { publish: true, subscribe: true, sources: ['microphone'], message: true };
/** The teacher's laptop shares slides and calls on students; the room microphone carries the teacher's voice. */
export const TEACHER_GRANTS = { publish: true, subscribe: true, sources: ['screen'], message: true };
/** The camera token covers a lesson plus an hour of reconnects; camera.mjs asks again on every start. */
export const CAMERA_TTL = 3 * 3600;
const LIMIT = 20; // passcode attempts per IP address per minute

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
 * @param {import('@purpleume/server').PurpleumeClient | null} c.client
 * @param {string} c.apiSecret
 * @param {string} c.room            the class room, e.g. classroom-204
 * @param {string} c.classroomName   the camera's name in the room, e.g. "Room 204"
 * @param {string} c.cameraKey
 * @param {string} c.teacherPasscode
 * @param {string} c.studentPasscode
 * @param {boolean} [c.trustProxy]
 */
export function createHandler(c) {
  const ready = Boolean(c.signer) && [c.cameraKey, c.teacherPasscode, c.studentPasscode].every((s) => (s ?? '').length >= 12);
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

  // A student keeps their identity when the SDK reconnects: the first answer
  // carries a "seat" (identity + HMAC), which only this server can make.
  const seatMac = (identity) => createHmac('sha256', c.apiSecret).update(`classroom seat\n${c.room}\n${identity}`).digest('base64url');
  const identityOf = (seat) => {
    if (typeof seat !== 'string') return null;
    const dot = seat.lastIndexOf('.');
    const identity = seat.slice(0, dot);
    if (dot < 0 || !/^student-[0-9a-f]{12}$/.test(identity)) return null;
    const got = Buffer.from(seat.slice(dot + 1));
    const want = Buffer.from(seatMac(identity));
    return got.length === want.length && timingSafeEqual(got, want) ? identity : null;
  };
  const bearer = (req) => (req.headers.authorization ?? '').replace(/^Bearer /, '');

  async function api(method, path, req, body, ip) {
    if (!ready) return [500, { error: 'Set PURPLEUME_API_SECRET, CAMERA_KEY, TEACHER_PASSCODE and STUDENT_PASSCODE (12 characters or more) on the server' }];
    if (method !== 'POST') return [405, { error: 'use POST' }];
    if (!allow(ip)) return [429, { error: 'too many attempts, wait a minute' }];

    // The classroom PC: one token per FFmpeg start.
    if (path === '/api/camera-token') {
      if (!same(bearer(req), c.cameraKey)) return [401, { error: 'wrong camera key' }];
      const token = c.signer.mint({ room: c.room, identity: CAMERA_IDENTITY, name: c.classroomName, ttl: CAMERA_TTL, grants: CAMERA_GRANTS });
      return [200, { token, whipUrl: WHIP_URL }];
    }

    if (path === '/api/student-token') {
      if (!same(body?.passcode, c.studentPasscode)) return [401, { error: 'wrong passcode' }];
      const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
      if (!name) return [400, { error: 'enter your name' }];
      const kept = body?.seat == null ? null : identityOf(body.seat);
      if (body?.seat != null && !kept) return [400, { error: 'seat: not for this class' }];
      const identity = kept ?? `student-${randomBytes(6).toString('hex')}`;
      const token = c.signer.mint({ room: c.room, identity, name, ttl: 600, grants: STUDENT_GRANTS });
      return [200, { token, seat: `${identity}.${seatMac(identity)}` }];
    }

    // Everything else is the teacher's.
    if (!same(bearer(req), c.teacherPasscode)) return [401, { error: 'wrong passcode' }];

    if (path === '/api/teacher-token') {
      const token = c.signer.mint({ room: c.room, identity: TEACHER_IDENTITY, name: 'Teacher', ttl: 600, grants: TEACHER_GRANTS });
      return [200, { token }];
    }

    // The teacher's Mute and Unmute. A server mute holds for this identity and
    // source until the room closes, even if the student publishes again.
    if (path === '/api/mute') {
      const identity = body?.identity;
      if (typeof identity !== 'string' || !/^student-[0-9a-f]{12}$/.test(identity)) return [400, { error: 'identity: not a student' }];
      const muted = body?.muted !== false;
      try {
        await c.client.participants.mute(c.room, identity, { muted, sources: ['microphone'] });
      } catch (err) {
        if (err instanceof ApiError && err.code === 'not_found') return [404, { error: 'that student is not in the room' }];
        throw err;
      }
      return [200, { identity, muted }];
    }

    // End of the period: closing the room disconnects everyone and clears the
    // server mutes, so the next lesson starts clean.
    if (path === '/api/end') {
      await c.client.rooms.close(c.room).catch((err) => {
        if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
      });
      return [200, { closed: true }];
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
      if (req.method === 'GET' && (path === '/' || path === '/teacher')) {
        const file = path === '/' ? 'student.html' : 'teacher.html';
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

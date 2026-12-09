// POST /api/camera-token {"passcode": "..."}: a token that publishes a camera
// and a microphone into the room, for camera.html. It gives the player
// something to show; in production your stage may publish with OBS (WHIP)
// or any SDK instead.
import { createHash, timingSafeEqual } from 'node:crypto';

import { accessToken, clientIp, json, limiter, roomName } from '../lib/common.js';

// Passcode guesses per IP address per minute.
const allow = limiter(5);

/** Compares in constant time; hashing first makes both sides the same length. */
export function samePasscode(given, want) {
  if (typeof given !== 'string' || !want) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);

  const passcode = process.env.HOST_PASSCODE ?? '';
  const signer = accessToken();
  if (!signer || passcode.length < 12) {
    console.error('Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more), see .env.example.');
    return json({ error: 'Set PURPLEUME_API_SECRET and HOST_PASSCODE on the server' }, 500);
  }

  const body = await request.json().catch(() => null);
  if (!samePasscode(body?.passcode, passcode)) return json({ error: 'wrong passcode' }, 401);

  const token = signer.mint({
    room: roomName(),
    identity: 'camera', // one camera at a time: a second one replaces the first
    name: 'Camera',
    ttl: 600,
    grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false },
  });
  return json({ token });
}

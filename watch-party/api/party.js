// POST /api/party {"passcode", "video"}: the host starts a party and gets
// the invite to send to friends. The party is a room name and a video URL,
// signed into the invite; nothing is stored.
import { randomBytes } from 'node:crypto';

import { allow, clientIp, inviteFor, json, passcodeOk } from './_lib.js';

/** The video URL, if it is one a browser may load: https, or http on this computer. */
export function videoUrl(value) {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    const url = new URL(value.trim());
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    return url.protocol === 'https:' || local ? url.href : null;
  } catch {
    return null;
  }
}

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  if (!process.env.PURPLEUME_API_SECRET) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  if ((process.env.HOST_PASSCODE ?? '').length < 12) return json({ error: 'Set HOST_PASSCODE (12 or more characters) on the server' }, 500);

  const body = await request.json().catch(() => null);
  // A stand-in for your sign-in: only hosts may start parties.
  if (!passcodeOk(body?.passcode)) return json({ error: 'wrong passcode' }, 403);
  const video = videoUrl(body?.video);
  if (!video) return json({ error: 'video: an https:// URL of a video file' }, 400);

  const room = `party-${randomBytes(6).toString('hex')}`;
  return json({ room, invite: inviteFor(room, video) });
}

// The meeting API, written against the web's Request and Response so the
// same code runs as Vercel Functions (api/) and as a Node server (server.mjs)
// on your computer, Railway or any container host.
//
//   POST /api/meetings              { passcode }  -> { id, link }
//   POST /api/meetings/:id/join     { name }      -> { ticket }
//   POST /api/meetings/:id/token    Authorization: Bearer <ticket> -> { token }
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { cleanName, newMeetingId, roomOf, samePasscode, seal, unseal } from './meetings.mjs';

/** Seconds a token can be used to join. People already in the meeting stay connected. */
export const TOKEN_TTL = 600;
// Written out: a token without grants allows everything. Screen share needs
// 'screen' in sources; nobody here sends messages.
export const GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false };
/** The scheme of meeting links; the desktop app registers it (main.mjs). */
export const LINK_SCHEME = 'groupcall';

export function settingsFromEnv(env = process.env) {
  return { apiSecret: env.PURPLEUME_API_SECRET ?? '', hostPasscode: env.HOST_PASSCODE ?? '' };
}

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

async function body(request) {
  try {
    const value = await request.json();
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

const signers = new Map();

export async function handle(request, settings) {
  const secret = settings.apiSecret;
  if (!secret) return json({ error: 'Set PURPLEUME_API_SECRET on the server (see .env.example).' }, 500);
  if (request.method !== 'POST') return json({ error: 'use POST' }, 405);
  const path = new URL(request.url).pathname.replace(/\/+$/, '');

  // A new meeting. The passcode stands in for your sign-in: in your app,
  // signed-in users create meetings.
  if (path === '/api/meetings') {
    if (settings.hostPasscode.length < 12) return json({ error: 'Set HOST_PASSCODE to at least 12 characters (see .env.example).' }, 500);
    if (!samePasscode((await body(request)).passcode, settings.hostPasscode)) return json({ error: 'wrong passcode' }, 403);
    const id = newMeetingId(secret);
    return json({ id, link: `${LINK_SCHEME}://m/${id}` });
  }

  const m = path.match(/^\/api\/meetings\/([^/]+)\/(join|token)$/);
  if (!m) return json({ error: 'not found' }, 404);
  const [, meeting, action] = m;
  const room = roomOf(secret, meeting);
  if (!room) return json({ error: 'no such meeting' }, 404);

  // Anyone with the link enters a name. The server makes the identity and
  // signs it, with the meeting and the name, into a ticket the app keeps.
  if (action === 'join') {
    const name = cleanName((await body(request)).name);
    if (!name) return json({ error: 'enter your name' }, 400);
    return json({ ticket: seal(secret, { meeting, identity: `u-${randomUUID()}`, name }) });
  }

  // purpleume:excerpt start
  // A token for the meeting's room, for the person whose ticket is for this
  // meeting. The app asks for it to join, and again (getToken) when a
  // reconnect needs a fresh token.
  const auth = request.headers.get('authorization') ?? '';
  const attendee = unseal(secret, auth.startsWith('Bearer ') ? auth.slice(7) : '');
  if (!attendee) return json({ error: 'enter your name first' }, 401);
  // A ticket from another meeting does not open this one.
  if (attendee.meeting !== meeting) return json({ error: 'enter your name for this meeting' }, 403);

  let signer = signers.get(secret);
  if (!signer) signers.set(secret, (signer = new AccessToken({ apiSecret: secret })));
  // Signed locally, without a request to purpleUMe. The room comes from the
  // signed meeting id, the identity and the name from the signed ticket.
  const token = signer.mint({ room, identity: attendee.identity, name: attendee.name, ttl: TOKEN_TTL, grants: GRANTS });
  return json({ token });
  // purpleume:excerpt end
}

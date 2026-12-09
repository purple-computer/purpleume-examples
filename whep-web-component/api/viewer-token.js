// GET /api/viewer-token: a token that can watch the room and nothing else.
// The <whep-player> element asks for a new one before every connection.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same GET.
import { randomBytes } from 'node:crypto';

import { accessToken, clientIp, corsHeaders, json, limiter, roomName } from '../lib/common.js';

const allow = limiter();

// Preflight. The element sends a plain GET, so browsers only preflight when
// a page adds headers of its own.
export function OPTIONS(request) {
  const cors = corsHeaders(request);
  if (!cors) return new Response(null, { status: 403 });
  return new Response(null, {
    status: 204,
    headers: { ...cors, 'access-control-allow-methods': 'GET', 'access-control-max-age': '600' },
  });
}

export function GET(request) {
  const cors = corsHeaders(request);
  if (!cors) {
    // Readable by the refused page, so the player stops instead of retrying
    // what looks like a network error. It carries no token.
    const origin = request.headers.get('origin');
    return json({ error: 'this site may not embed the player (ALLOWED_ORIGINS)' }, 403, { 'access-control-allow-origin': origin, vary: 'Origin' });
  }
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429, cors);

  const signer = accessToken();
  if (!signer) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500, cors);
  }

  // Anyone who can open the page may watch. This is the place to check a
  // session, a paid ticket or the referrer before minting.
  const token = signer.mint({
    room: roomName(), // decided here, never by the page
    // WHEP allows one session per identity: every viewer gets its own, or a
    // second viewer would replace the first.
    identity: `viewer-${randomBytes(6).toString('hex')}`,
    name: 'Viewer',
    ttl: 120, // seconds to start playing; a session that runs is not cut off
    // Written out: a token without grants allows everything.
    grants: { publish: false, subscribe: true, sources: [], message: false },
  });
  return json({ token }, 200, cors);
}

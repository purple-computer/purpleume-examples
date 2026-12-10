// The /api/mute handler (api/mute.js), with the REST client passed in so the
// tests can check it without a network.
import { ApiError, ConnectionError, PurpleumeClient } from '@purpleume/server';

import { configOf, IDENTITY_RE, json, roleOf, ROOM_RE } from './token.js';

const SOURCES = ['microphone', 'camera'];

let client;
function purpleume(secret) {
  return (client ??= new PurpleumeClient({ apiSecret: secret }));
}

export async function handleMute(request, env = process.env, rest = null) {
  if (request.method !== 'POST') return json({ error: 'use POST' }, 405);
  const config = configOf(env);
  if (config.error) return json({ error: config.error }, 500);
  // Only a host may mute others. In your application, check the session and
  // the host role in your own records here.
  if (roleOf(request, config) !== 'host') return json({ error: 'only a host can mute people' }, 403);

  const body = await request.json().catch(() => null);
  const room = typeof body?.room === 'string' ? body.room : '';
  const identity = typeof body?.identity === 'string' ? body.identity : '';
  const source = body?.source;
  if (!ROOM_RE.test(room) || !IDENTITY_RE.test(identity) || !SOURCES.includes(source) || typeof body.muted !== 'boolean') {
    return json({ error: 'room, identity, source (microphone or camera) and muted are required' }, 400);
  }
  if (identity.startsWith('host-')) return json({ error: 'hosts are not muted from here' }, 400);

  try {
    await (rest ?? purpleume(config.secret)).participants.mute(room, identity, { muted: body.muted, sources: [source] });
  } catch (err) {
    if (err instanceof ApiError && err.code === 'not_found') return json({ error: 'not in the room' }, 404);
    if (err instanceof ApiError) return json({ error: err.code }, err.status >= 500 ? 502 : err.status);
    if (err instanceof ConnectionError) return json({ error: 'purpleUMe could not be reached' }, 502);
    throw err;
  }
  // Who muted whom: keep this in your own records.
  console.log(JSON.stringify({ event: body.muted ? 'muted' : 'unmuted', room, identity, source, at: new Date().toISOString() }));
  return new Response(null, { status: 204 });
}

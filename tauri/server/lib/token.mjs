// The token endpoint, written against the web's Request and Response so the
// same code runs as a Vercel Function (api/token.mjs) and as a Node server
// (server.mjs) on your computer, Railway or any container host.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

/** Seconds a token can be used to join; people already in the call stay connected. */
export const TOKEN_TTL = 600;
// Written out: a token without grants allows everything. The desktop app
// sends its camera and microphone; it shares no screen and sends no messages.
export const GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false };

const ROOM = /^[A-Za-z0-9_-]{1,64}$/;
const IDENTITY = /^desk-[0-9a-f]{16}$/;

export function settingsFromEnv(env = process.env) {
  return {
    apiSecret: env.PURPLEUME_API_SECRET,
    passcode: env.CALL_PASSCODE,
    // The pages that may call the endpoint: the app's page in the WebView
    // (http://tauri.localhost on Windows, tauri://localhost on macOS and
    // Linux) and the Vite dev server of `tauri dev`.
    corsOrigins: (env.CORS_ORIGINS ?? 'http://tauri.localhost,tauri://localhost,http://localhost:1420').split(',').map((o) => o.trim()).filter(Boolean),
  };
}

const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });

/** CORS headers for a browser page in settings.corsOrigins, none otherwise. */
export function corsHeaders(request, settings) {
  const origin = request.headers.get('origin');
  if (!origin || !(settings.corsOrigins ?? []).includes(origin)) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST',
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-max-age': '600',
    vary: 'origin',
  };
}

/** Compares without leaking, through timing, how much of the passcode matched. */
function samePasscode(given, expected) {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

const signers = new Map();

/**
 * POST /api/token with `Authorization: Bearer <passcode>` and
 * `{ room, name, identity? }`. Answers `{ token, identity }`.
 *
 * The passcode stands in for your sign-in. The identity is made here on the
 * first request and sent back by the app when the SDK needs a fresh token,
 * so a reconnection stays the same participant.
 */
export async function handleToken(request, settings) {
  const cors = corsHeaders(request, settings);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const res = await answer(request, settings);
  for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
  return res;
}

async function answer(request, settings) {
  if (request.method !== 'POST') return json({ error: 'use POST' }, 405);
  if (!settings.apiSecret) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return json({ error: 'the token server has no API key' }, 500);
  }
  if (!settings.passcode || settings.passcode.length < 12) {
    console.error('Set CALL_PASSCODE to at least 12 characters (see .env.example).');
    return json({ error: 'the token server has no passcode' }, 500);
  }

  const auth = request.headers.get('authorization') ?? '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!given || !samePasscode(given, settings.passcode)) return json({ error: 'wrong passcode' }, 401);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'send JSON' }, 400);
  }
  const room = typeof body?.room === 'string' ? body.room : '';
  if (!ROOM.test(room)) return json({ error: 'room: letters, digits, - and _, up to 64' }, 400);
  const name = typeof body.name === 'string' ? body.name.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 40) : '';
  if (!name) return json({ error: 'name is required' }, 400);
  let identity = typeof body.identity === 'string' ? body.identity : '';
  if (identity && !IDENTITY.test(identity)) return json({ error: 'invalid identity' }, 400);
  identity ||= `desk-${randomBytes(8).toString('hex')}`;

  let signer = signers.get(settings.apiSecret);
  if (!signer) signers.set(settings.apiSecret, (signer = new AccessToken({ apiSecret: settings.apiSecret })));
  // Signed locally, without a request to purpleUMe. The desktop app never
  // holds the API key secret, only this token.
  const token = signer.mint({ room, identity, name, ttl: TOKEN_TTL, grants: GRANTS });
  return json({ token, identity });
}

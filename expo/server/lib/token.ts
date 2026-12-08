// The token endpoint, written against the web's Request and Response so the
// same code runs as a Vercel Function (api/token.ts) and on your computer
// (dev.ts).
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { AccessToken } from '@purpleume/server';

export type Settings = {
  /** PURPLEUME_API_SECRET: the API key secret (pum_sk_...). */
  apiSecret?: string;
  /** CALL_PASSCODE: what the app sends to get a token, at least 12 characters. */
  passcode?: string;
};

export function settingsFromEnv(env: Record<string, string | undefined> = process.env): Settings {
  return { apiSecret: env.PURPLEUME_API_SECRET, passcode: env.CALL_PASSCODE };
}

const ROOM = /^[A-Za-z0-9_-]{1,64}$/;
const IDENTITY = /^user-[0-9a-f]{16}$/;

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** Compares without leaking, through timing, how much of the passcode matched. */
function samePasscode(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

const signers = new Map<string, AccessToken>();

/**
 * POST /api/token with `Authorization: Bearer <passcode>` and
 * `{ room, name, identity? }`. Answers `{ token, identity }`.
 *
 * The passcode stands in for your sign-in: whoever knows it can join any room
 * of this app. The identity is made here on the first request and sent back by
 * the app when the SDK needs a fresh token, so a reconnection stays the same
 * participant.
 */
export async function handleToken(request: Request, settings: Settings): Promise<Response> {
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

  let body: { room?: unknown; name?: unknown; identity?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'send JSON' }, 400);
  }
  const room = typeof body.room === 'string' ? body.room : '';
  if (!ROOM.test(room)) return json({ error: 'room: letters, digits, - and _, up to 64' }, 400);
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 40) : '';
  if (!name) return json({ error: 'name is required' }, 400);
  let identity = typeof body.identity === 'string' ? body.identity : '';
  if (identity && !IDENTITY.test(identity)) return json({ error: 'invalid identity' }, 400);
  identity ||= `user-${randomBytes(8).toString('hex')}`;

  let signer = signers.get(settings.apiSecret);
  if (!signer) signers.set(settings.apiSecret, (signer = new AccessToken({ apiSecret: settings.apiSecret })));
  // Signed locally, without a request to purpleUMe.
  const token = signer.mint({
    room,
    identity,
    name,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  });
  return json({ token, identity });
}

// Stand-ins for your sign-in: who the app's user is, in a signed string the
// app keeps and sends back as `Authorization: Bearer <session>`. Any change
// breaks the MAC. The consultant's session comes from the passcode; a
// client's is made with their first booking and holds a random client id.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { ConfigError } from './errors.js';

export type Session = { role: 'consultant' } | { role: 'client'; id: string };

const CONSULTANT_SECONDS = 12 * 3600;
const CLIENT_SECONDS = 180 * 24 * 3600;

function mac(value: string): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  // A key of its own for sessions, derived from the API key secret.
  return createHmac('sha256', secret).update(`paid-consultation-flutter session\n${value}`).digest('base64url');
}

export function seal(session: Session, now = Date.now()): string {
  const seconds = session.role === 'consultant' ? CONSULTANT_SECONDS : CLIENT_SECONDS;
  const data = Buffer.from(JSON.stringify({ ...session, exp: Math.floor(now / 1000) + seconds })).toString('base64url');
  return `${data}.${mac(data)}`;
}

export function unseal(value: string | undefined, now = Date.now()): Session | null {
  const m = value?.match(/^([\w-]+)\.([\w-]+)$/);
  if (!m) return null;
  const given = Buffer.from(m[2]);
  const want = Buffer.from(mac(m[1]));
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  const s = JSON.parse(Buffer.from(m[1], 'base64url').toString()) as Session & { exp: number };
  if (s.exp * 1000 <= now) return null;
  if (s.role === 'consultant') return { role: 'consultant' };
  return s.role === 'client' && /^c-[0-9a-f-]{36}$/.test(s.id) ? { role: 'client', id: s.id } : null;
}

export const newClientId = () => `c-${randomUUID()}`;

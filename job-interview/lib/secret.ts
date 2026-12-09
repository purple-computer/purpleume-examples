// Keys of this app's own, derived from the API key secret: cookies, the
// candidate's link. Server-side only.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { ConfigError } from './errors';

export function apiSecret(): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

export function mac(kind: string, ...parts: string[]): string {
  return createHmac('sha256', apiSecret()).update(['job-interview', kind, ...parts].join('\n')).digest('base64url');
}

export function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

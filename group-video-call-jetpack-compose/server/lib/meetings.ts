// Meeting ids without a database: a random part and a MAC of it, made with a
// key derived from the API key secret. Only this server can make ids that
// pass `roomOf`, so a made-up id gets no token.
import { createHmac, randomInt } from 'node:crypto';

import { ConfigError } from './errors.js';

// Letters and digits that are hard to mix up when read aloud or typed.
const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

function tag(random: string): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return createHmac('sha256', secret).update(`group-video-call-jetpack-compose meeting\n${random}`).digest('hex').slice(0, 12);
}

/** A new meeting id, like "k7mq2dxp4a-3f9c0a1b2c3d". */
export function newMeetingId(): string {
  let random = '';
  for (let i = 0; i < 10; i++) random += ALPHABET[randomInt(ALPHABET.length)];
  return `${random}-${tag(random)}`;
}

/** The room of a meeting id this server made, or null for any other value. */
export function roomOf(id: unknown): string | null {
  if (typeof id !== 'string') return null;
  const m = id.trim().toLowerCase().match(/^([a-km-np-z2-9]{10})-([0-9a-f]{12})$/);
  if (!m || tag(m[1]) !== m[2]) return null;
  return `meet-${m[1]}`;
}

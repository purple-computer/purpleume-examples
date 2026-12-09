import { createHmac } from 'node:crypto';

/** The cookie that holds a visitor's random id. */
export const ID_COOKIE = 'audio-rooms-id';
/** The cookie that holds the name the visitor chose. */
export const NAME_COOKIE = 'audio-rooms-name';

/** A cookie value this application made: "u-" and a UUID. */
export function isIdCookie(value: string | undefined): value is string {
  return value !== undefined && /^u-[0-9a-f-]{36}$/.test(value);
}

export function newIdCookie(): string {
  return `u-${crypto.randomUUID()}`;
}

/**
 * The identity shown in the room for a cookie value. Everyone in the room
 * sees identities, and the cookie value would let them act as this person
 * (open their rooms as host, for one), so the identity is an HMAC of it.
 */
export function identityOf(apiSecret: string, cookieValue: string): string {
  const mac = createHmac('sha256', apiSecret).update(`audio-rooms identity\n${cookieValue}`).digest('hex');
  return `u-${mac.slice(0, 32)}`;
}

/** A display name: trimmed, without control characters, 1 to 40 characters; null when nothing is left. */
export function cleanName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const name = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
  return name || null;
}

/** A topic for a new room, by the same rules, up to 80 characters. */
export function cleanTopic(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const topic = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
  return topic || null;
}

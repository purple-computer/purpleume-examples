import { createHmac } from 'node:crypto';

/** The cookie that holds a visitor's random id. */
export const VISITOR_COOKIE = 'random-chat-id';

/** A cookie value this application made: "u-" and a UUID. */
export function isVisitorCookie(value: string | undefined): value is string {
  return value !== undefined && /^u-[0-9a-f-]{36}$/.test(value);
}

export function newVisitorCookie(): string {
  return `u-${crypto.randomUUID()}`;
}

/**
 * The identity shown in the room for a cookie value.
 *
 * The identity is not the cookie value itself: the other person in the call
 * sees the identity, and with the cookie value they could act as this visitor
 * (leave their match, report as them). The identity is an HMAC of the cookie
 * value, so it cannot be turned back into the cookie.
 */
export function identityOf(apiSecret: string, cookieValue: string): string {
  const mac = createHmac('sha256', apiSecret).update(`random-chat identity\n${cookieValue}`).digest('hex');
  return `v-${mac.slice(0, 32)}`;
}

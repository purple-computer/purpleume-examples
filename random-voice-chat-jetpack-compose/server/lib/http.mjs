// Small helpers shared by the routes.

/** A missing or wrong setting: answered as a 500 that says what to set. */
export class ConfigError extends Error {}

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** The value of `Authorization: Bearer <value>`, or "". */
export function bearer(request) {
  const auth = request.headers.get('authorization') ?? '';
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}

/** True for 127.0.0.0/8 and ::1, also written as IPv4-mapped IPv6. */
export function isLoopback(ip) {
  return ip === '::1' || /^(::ffff:)?127\./i.test(ip);
}

/**
 * The client's IP address as the hosting platform reports it, or "" when the
 * server runs without a proxy in front (on your computer).
 */
export function clientIp(request) {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded ? forwarded.split(',')[0].trim() : (request.headers.get('x-real-ip')?.trim() ?? '');
  return isLoopback(ip) ? '' : ip;
}

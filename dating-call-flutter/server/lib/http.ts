import { ConfigError } from './errors.js';
import { isLoopback } from './ip.js';

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** Turns a missing setting into a 500 that says what to do. */
export async function handle(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    console.error(err);
    return json({ error: 'internal error' }, 500);
  }
}

/** The value of `Authorization: Bearer <value>`, or ''. */
export function bearer(request: Request): string {
  const auth = request.headers.get('authorization') ?? '';
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}

/**
 * The client's IP address as the hosting platform reports it, or "" when the
 * server runs without a proxy in front (on your computer). Behind your own
 * proxy, make sure it sets X-Forwarded-For and that clients cannot.
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded ? forwarded.split(',')[0].trim() : (request.headers.get('x-real-ip')?.trim() ?? '');
  // Everyone on your computer shares the loopback address: it says nothing.
  return isLoopback(ip) ? '' : ip;
}

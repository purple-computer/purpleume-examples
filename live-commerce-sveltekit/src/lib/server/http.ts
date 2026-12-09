// What the endpoints share: the session in the cookie, and the { status, body }
// answers of show.ts as JSON that is never cached.
import { json, type Cookies } from '@sveltejs/kit';

import { apiSecret } from './config.ts';
import { COOKIE, SESSION_SECONDS, seal, unseal } from './session.ts';
import type { Session } from './shop.ts';

/** The session in the request's cookie, or null. */
export function sessionOf(cookies: Cookies): Session | null {
  return unseal<Session>(apiSecret(), cookies.get(COOKIE));
}

export function setSession(cookies: Cookies, session: Session): void {
  cookies.set(COOKIE, seal(apiSecret(), session), { path: '/', httpOnly: true, sameSite: 'lax', maxAge: SESSION_SECONDS });
}

export function answer(a: { status: number; body: unknown }): Response {
  return json(a.body, { status: a.status, headers: { 'cache-control': 'no-store' } });
}

/** The productId of a JSON body, or "". */
export async function productIdOf(request: Request): Promise<string> {
  const body = (await request.json().catch(() => null)) as { productId?: unknown } | null;
  return typeof body?.productId === 'string' ? body.productId : '';
}

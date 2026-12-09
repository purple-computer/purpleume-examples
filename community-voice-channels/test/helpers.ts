// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.MODERATOR_PASSCODE = 'moderator passcode for tests';

import type { Role } from '../lib/channels';
import { COOKIE, memberValue } from '../lib/session';

export const cookie = (name: string, role: Role) => `${COOKIE}=${memberValue(name, role)}`;

export function request(path: string, cookieHeader: string | null, body?: unknown, method = 'POST'): Request {
  const h: Record<string, string> = { 'content-type': 'application/json' };
  if (cookieHeader) h.cookie = cookieHeader;
  return new Request(`http://localhost${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
}

export const params = (id: string) => ({ params: Promise.resolve({ id }) });

// Who is behind the signed cookies: a member, or the host.
import { kv } from './kv';
import { getMember, type Member } from './salon';
import { sessionOf } from './session';

export const MEMBER_COOKIE = 'salon-member';
export const HOST_COOKIE = 'salon-host';
export const HOST_IDENTITY = 'host';

export async function memberOf(request: Request): Promise<Member | null> {
  const s = sessionOf<{ member: string }>(request, MEMBER_COOKIE);
  return s ? getMember(kv(), s.member) : null;
}

export function isHost(request: Request): boolean {
  return sessionOf<{ role: string }>(request, HOST_COOKIE)?.role === 'host';
}

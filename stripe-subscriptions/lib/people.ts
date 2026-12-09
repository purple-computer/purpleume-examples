// Who is behind the signed cookies: a member, or the host.
import { sessionOf } from './session';

export const MEMBER_COOKIE = 'ss-member';
export const HOST_COOKIE = 'ss-host';
export const HOST_IDENTITY = 'host';

export type MemberSession = { member: string };

export function memberSessionOf(request: Request): MemberSession | null {
  const s = sessionOf<MemberSession>(request, MEMBER_COOKIE);
  return typeof s?.member === 'string' ? s : null;
}

export function isHost(request: Request): boolean {
  return sessionOf<{ role: string }>(request, HOST_COOKIE)?.role === 'host';
}

/** The live room. Rooms start when the first person joins: the app only picks the name. */
export function liveRoom(): string {
  return process.env.LIVE_ROOM || 'members-live';
}

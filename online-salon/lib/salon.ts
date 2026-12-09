// Members and sessions: the app's own state. Every token request checks the
// membership, the session's time and the session's ban list here.
import { randomBytes, randomUUID } from 'node:crypto';

import type { Kv } from './kv';

export interface Member {
  /** The participant identity in every session room: member-<uuid>. */
  id: string;
  name: string;
  /** The code of the member's sign-in link. */
  code: string;
  active: boolean;
  joinedAt: number;
}

export interface Session {
  id: string;
  title: string;
  start: number;
  minutes: number;
  /** Members the host brought on camera. */
  speakers: string[];
  /** Members removed with a ban: no new token for this session. */
  banned: string[];
}

/** Members may join from this long before the start. */
export const EARLY_MS = 10 * 60_000;

export const roomOf = (session: Pick<Session, 'id'>) => `salon-${session.id}`;

export type Door = 'not_yet' | 'open' | 'over';
export function doorOf(session: Session, now: number): Door {
  if (now < session.start - EARLY_MS) return 'not_yet';
  if (now >= session.start + session.minutes * 60_000) return 'over';
  return 'open';
}

// Members.
export async function listMembers(kv: Kv): Promise<Member[]> {
  return (await kv.get<Member[]>('members')) ?? [];
}
export async function getMember(kv: Kv, id: string): Promise<Member | null> {
  return (await listMembers(kv)).find((m) => m.id === id) ?? null;
}
export async function memberOfCode(kv: Kv, code: string): Promise<Member | null> {
  return /^[\w-]{22}$/.test(code) ? ((await listMembers(kv)).find((m) => m.code === code) ?? null) : null;
}
export async function addMember(kv: Kv, name: string, now: number): Promise<Member> {
  const member: Member = { id: `member-${randomUUID()}`, name, code: randomBytes(16).toString('base64url'), active: true, joinedAt: now };
  await kv.set('members', [...(await listMembers(kv)), member]);
  return member;
}
export async function setActive(kv: Kv, id: string, active: boolean): Promise<Member | null> {
  const members = await listMembers(kv);
  const m = members.find((x) => x.id === id);
  if (!m) return null;
  m.active = active;
  await kv.set('members', members);
  return m;
}

// Sessions.
export async function listSessions(kv: Kv): Promise<Session[]> {
  return (await kv.get<Session[]>('sessions')) ?? [];
}
export async function getSession(kv: Kv, id: string): Promise<Session | null> {
  return (await listSessions(kv)).find((s) => s.id === id) ?? null;
}
export async function addSession(kv: Kv, title: string, start: number, minutes: number): Promise<Session> {
  const session: Session = { id: randomBytes(6).toString('hex'), title, start, minutes, speakers: [], banned: [] };
  const sessions = [...(await listSessions(kv)), session].sort((a, b) => a.start - b.start);
  await kv.set('sessions', sessions);
  return session;
}
export async function updateSession(kv: Kv, id: string, change: (s: Session) => Session): Promise<Session | null> {
  const sessions = await listSessions(kv);
  const i = sessions.findIndex((s) => s.id === id);
  if (i < 0) return null;
  sessions[i] = change(sessions[i]);
  await kv.set('sessions', sessions);
  return sessions[i];
}

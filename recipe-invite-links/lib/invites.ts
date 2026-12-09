// Invites: your data. A link carries a secret code; the code leads to the
// invite, the invite to its room and its grants. purpleUMe sees only the room
// and the identities.
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import type { Grants } from '@purpleume/server';

import type { Kv } from './kv';
import { apiSecret } from './purpleume';

export type Kind = 'speaker' | 'watch';

export interface Invite {
  /** Public: in the room name and the guests' identities. */
  id: string;
  /** Secret: only in the link. */
  code: string;
  title: string;
  room: string;
  kind: Kind;
  maxGuests: number;
  /** Milliseconds since 1970 (UTC). */
  expiresAt: number;
  revoked: boolean;
  createdAt: number;
}

/** What each kind of link lets a guest do. Written out: a token without grants allows everything. */
export const GRANTS: Record<Kind, Grants> = {
  speaker: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  watch: { publish: false, subscribe: true, message: false },
};

export const MAX_HOURS = 24 * 7;
export const MAX_GUESTS = 9; // a Free project allows 10 people in a room: the host and 9 guests

/** The checked fields of a new invite, or an error message. */
export function parseNew(body: unknown): { title: string; hours: number; maxGuests: number; kind: Kind } | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const title = typeof b.title === 'string' ? b.title.trim() : '';
  const hours = Number(b.hours);
  const maxGuests = Number(b.maxGuests);
  if (!title || [...title].length > 80) return { error: 'title: 1 to 80 characters' };
  if (!Number.isInteger(hours) || hours < 1 || hours > MAX_HOURS) return { error: `hours: 1 to ${MAX_HOURS}` };
  if (!Number.isInteger(maxGuests) || maxGuests < 1 || maxGuests > MAX_GUESTS) return { error: `maxGuests: 1 to ${MAX_GUESTS}` };
  if (b.kind !== 'speaker' && b.kind !== 'watch') return { error: 'kind: speaker or watch' };
  return { title, hours, maxGuests, kind: b.kind };
}

export async function createInvite(kv: Kv, fields: { title: string; hours: number; maxGuests: number; kind: Kind }, now = Date.now()): Promise<Invite> {
  const id = randomBytes(4).toString('hex');
  // A random UUID: 122 random bits, so a code cannot be guessed.
  const invite: Invite = { id, code: randomUUID(), room: `invite-${id}`, revoked: false, createdAt: now, expiresAt: now + fields.hours * 3600_000, ...fields };
  await kv.set(`invite:${id}`, invite);
  await kv.set(`code:${invite.code}`, id);
  await kv.push('invites', id, 50);
  return invite;
}

export const byId = (kv: Kv, id: string) => kv.get<Invite>(`invite:${id}`);

export async function byCode(kv: Kv, code: string): Promise<Invite | null> {
  if (!/^[0-9a-f-]{36}$/.test(code)) return null;
  const id = await kv.get<string>(`code:${code}`);
  return id ? byId(kv, id) : null;
}

export async function recent(kv: Kv): Promise<Invite[]> {
  const ids = await kv.list<string>('invites');
  return (await Promise.all(ids.map((id) => byId(kv, id)))).filter((i): i is Invite => i !== null);
}

/** Why the link no longer lets anyone in, or null. */
export function closedReason(invite: Invite, now = Date.now()): 'revoked' | 'expired' | null {
  if (invite.revoked) return 'revoked';
  if (now >= invite.expiresAt) return 'expired';
  return null;
}

export const guests = async (kv: Kv, invite: Invite) => (await kv.get<number>(`guests:${invite.id}`)) ?? 0;

/** Every guest of a link gets an identity with the link's id in it, so revoking finds them. */
export const guestPrefix = (invite: Invite) => `guest-${invite.id}-`;

// The SDK asks for a new token when it reconnects (getToken). It must come
// back as the same guest, so the first answer carries a "seat": the identity
// and an HMAC of it with the room. Only this server can make one.
const seatMac = (room: string, identity: string) =>
  createHmac('sha256', apiSecret()).update(`recipe-invite-links seat\n${room}\n${identity}`).digest('base64url');

export const seatFor = (room: string, identity: string) => `${identity}.${seatMac(room, identity)}`;

export function identityOfSeat(invite: Invite, seat: unknown): string | null {
  if (typeof seat !== 'string') return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !identity.startsWith(guestPrefix(invite))) return null;
  const given = Buffer.from(seat.slice(dot + 1));
  const want = Buffer.from(seatMac(invite.room, identity));
  return given.length === want.length && timingSafeEqual(given, want) ? identity : null;
}

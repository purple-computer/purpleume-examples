// Talks without a database. A talk id is ten random characters and a MAC of
// them, so only this server makes ids that open a room: talk-<random part>.
// A stage invitation is a MAC of the room, the listener's identity and an
// expiry, sent to that listener only as a room message.
import { randomBytes } from 'node:crypto';

import { mac, same } from './secret';

export const ID_RE = /^([a-z0-9]{10})-([\w-]{12})$/;
/** The start of every room name. The front page and the recap show these rooms only. */
export const ROOM_PREFIX = process.env.ROOM_PREFIX || 'talk-';
/** A listener has this long to accept an invitation to the stage. */
export const INVITE_SECONDS = 120;

const tag = (random: string) => mac('talk', random).slice(0, 12);

export function newTalkId(): string {
  const random = Array.from(randomBytes(10), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
  return `${random}-${tag(random)}`;
}

/** The room of a talk id, or null when the id was not made by this server. */
export function roomOf(id: string): string | null {
  const m = ID_RE.exec(id);
  return m && same(m[2], tag(m[1])) ? `${ROOM_PREFIX}${m[1]}` : null;
}

/** The talk id of a room name from the REST API, or null for rooms of other apps. */
export function idOfRoom(room: string): string | null {
  const random = room.startsWith(ROOM_PREFIX) ? room.slice(ROOM_PREFIX.length) : '';
  return /^[a-z0-9]{10}$/.test(random) ? `${random}-${tag(random)}` : null;
}

export function invite(room: string, identity: string, now = Date.now()): string {
  const until = String(Math.floor(now / 1000) + INVITE_SECONDS);
  return `${until}.${mac('invite', room, identity, until)}`;
}

export function isInvite(room: string, identity: string, given: unknown, now = Date.now()): boolean {
  const m = typeof given === 'string' ? /^(\d{10})\.([\w-]{43})$/.exec(given) : null;
  return Boolean(m && Number(m[1]) * 1000 >= now && same(m[2], mac('invite', room, identity, m[1])));
}

/** A topic: trimmed, without control characters, at most 80 characters. */
export function cleanTopic(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 80);
}

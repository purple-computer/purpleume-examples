// The event's server-side rules: rooms, roles and passcodes.
import { timingSafeEqual } from 'node:crypto';

import type { Kv } from './kv';
import { BOOTHS, boothOf, type Role } from './program';

export interface Session {
  id: string;
  name: string;
  role: Role;
}

/**
 * Every room name starts with the event id: `<EVENT_ID>-stage` and
 * `<EVENT_ID>-booth-<booth id>`. Set EVENT_ID to run another event on the
 * same purpleUMe project.
 */
export function eventId(): string {
  return process.env.EVENT_ID || 'devconf';
}

export function stageRoom(): string {
  return `${eventId()}-stage`;
}

export function boothRoom(boothId: string): string {
  return `${eventId()}-booth-${boothId}`;
}

/** The room for a target the browser asked for, or null for a place that is not on the program. */
export function roomFor(target: unknown): string | null {
  if (target === 'stage') return stageRoom();
  const booth = typeof target === 'string' ? boothOf(target) : undefined;
  return booth ? boothRoom(booth.id) : null;
}

/** The booth a room belongs to, for the webhook. */
export function boothIdOfRoom(room: string): string | undefined {
  return BOOTHS.find((b) => boothRoom(b.id) === room)?.id;
}

/**
 * The role a passcode gives: SPEAKER_PASSCODE makes a speaker, STAFF_PASSCODE
 * booth staff. Passcodes shorter than 12 characters are ignored, so an unset
 * or weak variable lets nobody in.
 */
export function roleForPasscode(given: string): Role | null {
  for (const [role, name] of [['speaker', 'SPEAKER_PASSCODE'], ['staff', 'STAFF_PASSCODE']] as const) {
    const want = process.env[name];
    if (!want || want.length < 12) continue;
    const a = Buffer.from(given);
    const b = Buffer.from(want);
    if (a.length === b.length && timingSafeEqual(a, b)) return role;
  }
  return null;
}

/** Wrong passcodes allowed per address in ten minutes. */
const TRIES = 10;

/** Counts a wrong passcode; true once an address has tried too often. */
export async function tooManyTries(store: Kv, ip: string): Promise<boolean> {
  const window = Math.floor(Date.now() / 600_000);
  return (await store.incr(`tries:${ip || 'unknown'}:${window}`, 600)) > TRIES;
}

/** The client's address as the hosting platform reports it ("" on your computer). */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  return forwarded ? forwarded.split(',')[0].trim() : '';
}

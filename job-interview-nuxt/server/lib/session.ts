// A stand-in for your sign-in: interviewers type their name and the shared
// INTERVIEWER_PASSCODE, and get a signed cookie. Replace it with your auth
// library's session; what matters is that only panel members reach the
// interviewer routes, and that their identity comes from the server.
import { randomUUID } from 'node:crypto';

import { mac, same } from './secret';

export const COOKIE = 'job-interview-session';
export const SESSION_SECONDS = 12 * 3600;

export interface Interviewer {
  /** The participant identity in every interview room: interviewer-<uuid>. */
  id: string;
  name: string;
}

/** Compares the HMACs, so the lengths say nothing about the passcode. */
export function passcodeOk(secret: string, want: string, given: unknown): boolean {
  return typeof given === 'string' && same(mac(secret, 'pass', given), mac(secret, 'pass', want));
}

export function sessionValue(secret: string, name: string, now = Date.now()): string {
  const id = `interviewer-${randomUUID()}`;
  const until = Math.floor(now / 1000) + SESSION_SECONDS;
  const body = `${id}.${Buffer.from(name).toString('base64url')}.${until}`;
  return `${body}.${mac(secret, 'session', body)}`;
}

export function interviewerFromValue(secret: string, value: string | undefined, now = Date.now()): Interviewer | null {
  const m = value?.match(/^(interviewer-[0-9a-f-]{36})\.([\w-]+)\.(\d+)\.([\w-]{43})$/);
  if (!m || Number(m[3]) * 1000 < now) return null;
  if (!same(m[4]!, mac(secret, 'session', `${m[1]}.${m[2]}.${m[3]}`))) return null;
  return { id: m[1]!, name: Buffer.from(m[2]!, 'base64url').toString() };
}

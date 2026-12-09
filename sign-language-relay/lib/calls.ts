// Calls and their three links. The server decides who has which role, so
// every page knows who the interpreter is from the same source.
import { randomBytes } from 'node:crypto';

import type { Kv } from './kv';

export type Role = 'deaf' | 'hearing' | 'interpreter';
export const ROLES: Role[] = ['deaf', 'hearing', 'interpreter'];

export interface Call {
  id: string;
  createdAt: number;
  names: Record<Role, string>;
  /** The code of each role's link. */
  codes: Record<Role, string>;
  endedAt?: number;
}

/** A call is forgotten a day after it was made. */
const CALL_SECONDS = 24 * 3600;

export const roomOf = (callId: string) => `slr-${callId}`;
/** The identity of a role in a call: the pages pin `interpreter-<call>`. */
export const identityOf = (role: Role, callId: string) => `${role}-${callId}`;

export async function createCall(kv: Kv, names: Record<Role, string>, now: number): Promise<Call> {
  const id = randomBytes(8).toString('hex');
  const codes = Object.fromEntries(ROLES.map((r) => [r, randomBytes(16).toString('base64url')])) as Record<Role, string>;
  const call: Call = { id, createdAt: now, names, codes };
  await kv.set(`call:${id}`, call, CALL_SECONDS);
  for (const role of ROLES) await kv.set(`code:${codes[role]}`, { call: id, role }, CALL_SECONDS);
  return call;
}

export async function getCall(kv: Kv, id: string): Promise<Call | null> {
  return /^[0-9a-f]{16}$/.test(id) ? kv.get<Call>(`call:${id}`) : null;
}

/** The call and the role of a link, or null. */
export async function joinOf(kv: Kv, code: string): Promise<{ call: Call; role: Role } | null> {
  if (!/^[\w-]{22}$/.test(code)) return null;
  const link = await kv.get<{ call: string; role: Role }>(`code:${code}`);
  const call = link ? await getCall(kv, link.call) : null;
  return call && link ? { call, role: link.role } : null;
}

export async function endCall(kv: Kv, call: Call, now: number): Promise<Call> {
  const ended = { ...call, endedAt: now };
  await kv.set(`call:${call.id}`, ended, CALL_SECONDS);
  return ended;
}

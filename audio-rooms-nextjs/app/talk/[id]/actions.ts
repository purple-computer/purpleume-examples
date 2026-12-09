'use server';

// Server Actions of the host's console. Each one checks the host's cookie and
// the talk id again: a Server Action is a public endpoint like any route.
import { cookies } from 'next/headers';
import { isValidIdentity } from '@purpleume/server';

import { inviteToStage, moveToAudience, removeListener, setSpeakerMuted } from '@/lib/purpleume';
import { HOST, HOST_COOKIE, isHostValue } from '@/lib/session';
import { roomOf } from '@/lib/talks';

export type Result = { ok: true } | { ok: false; error: string };

async function asHost(id: string, identity: string, run: (room: string) => Promise<void>): Promise<Result> {
  if (!isHostValue((await cookies()).get(HOST_COOKIE)?.value)) return { ok: false, error: 'sign in as the host' };
  const room = roomOf(id);
  if (!room) return { ok: false, error: 'no such talk' };
  if (!isValidIdentity(identity) || identity === HOST) return { ok: false, error: 'not this participant' };
  try {
    await run(room);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function invite(id: string, identity: string): Promise<Result> {
  return asHost(id, identity, (room) => inviteToStage(room, identity));
}

export async function toAudience(id: string, identity: string): Promise<Result> {
  return asHost(id, identity, (room) => moveToAudience(room, identity));
}

export async function mute(id: string, identity: string, muted: boolean): Promise<Result> {
  return asHost(id, identity, (room) => setSpeakerMuted(room, identity, muted));
}

export async function remove(id: string, identity: string, ban: boolean): Promise<Result> {
  return asHost(id, identity, (room) => removeListener(room, identity, ban));
}

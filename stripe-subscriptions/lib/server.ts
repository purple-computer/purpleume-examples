// What the routes share: the current member, and taking a member out of the room.
import { ApiError } from '@purpleume/server';

import { kv } from './kv';
import { getMember, type Member } from './members';
import { liveRoom, memberSessionOf } from './people';
import { rest } from './purpleume';

export async function currentMember(request: Request): Promise<Member | null> {
  const s = memberSessionOf(request);
  return s ? getMember(kv(), s.member) : null;
}

/** Removes a member from the live room the moment their subscription ends. */
export async function removeFromLive(member: Member): Promise<void> {
  try {
    await rest().participants.remove(liveRoom(), member.id);
  } catch (err) {
    // not_found: they were not in the room (or nobody was).
    if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
  }
}

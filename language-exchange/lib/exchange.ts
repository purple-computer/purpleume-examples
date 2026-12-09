// Server-side pieces shared by the route handlers.
import type { Pairing } from './languages';
import type { Learner, Session } from './matcher';
import { sessionSeconds } from './matcher';
import { accessToken } from './purpleume';

/** The profile in the session cookie. */
export type Profile = Learner;

export function identityOf(id: string): string {
  return `l-${id}`;
}

/** What the page needs to run the session: the room, the partner and the clock. */
export function pairingOf(s: Session, meId: string, now: number): Pairing {
  const partner = s.a.id === meId ? s.b : s.a;
  return {
    room: s.room,
    partner: { name: partner.name, speaks: partner.speaks, learns: partner.learns },
    startAt: s.startAt,
    switchAt: s.switchAt,
    endAt: s.endAt,
    now,
    first: s.first,
    second: s.second,
  };
}

/** A token for the session's room, valid a little longer than the session. */
export function mint(s: Session, me: Learner): string {
  return accessToken().mint({
    room: s.room,
    identity: identityOf(me.id),
    name: me.name,
    metadata: JSON.stringify({ speaks: me.speaks, learns: me.learns }),
    ttl: sessionSeconds() + 120,
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true },
  });
}

/** How long a reported person stays out of matching. */
export const BAN_SECONDS = 24 * 3600;

// What the token route decides, with no Nuxt or h3 in it, so the tests can
// call it directly. server/api/meetings/[id]/token.post.ts is the route around it.
import type { AccessToken } from '@purpleume/server';

import { roomOf } from './meetings';
import type { Attendee } from './session';

// Seconds a token is valid for joining. People already in the meeting stay;
// the SDK asks for a new token through getToken when it reconnects.
export const TTL = 600;

export type Answer = { status: number; body: { token?: string; error?: string } };

/** A token for the meeting's room, for the person who entered their name for this meeting. */
export function meetingToken(tokens: AccessToken, secret: string, meeting: string, attendee: Attendee | null): Answer {
  // purpleume:excerpt start
  const room = roomOf(secret, meeting);
  if (!room) return { status: 404, body: { error: 'no such meeting' } };
  if (!attendee) return { status: 401, body: { error: 'enter your name first' } };
  // A cookie from another meeting does not open this one.
  if (attendee.meeting !== meeting) return { status: 403, body: { error: 'enter your name for this meeting' } };

  const token = tokens.mint({
    // Both from the server: the room from the signed meeting id, the
    // identity from the signed cookie.
    room,
    identity: attendee.identity,
    name: attendee.name,
    ttl: TTL,
    // Written out: a token without grants allows everything. Screen share
    // needs 'screen' in sources; nobody here sends messages.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false },
  });
  return { status: 200, body: { token } };
  // purpleume:excerpt end
}

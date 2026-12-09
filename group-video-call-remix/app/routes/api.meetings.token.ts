// POST /api/meetings/:id/token: a token for the meeting's room, for the
// person who entered their name for this meeting. A resource route (no
// component): the SDK's getToken calls it to join and again when a
// reconnect needs a fresh token.
import { data } from 'react-router';

import { roomOf } from '../lib/meetings.server';
import { accessToken } from '../lib/purpleume.server';
import { attendeeOf } from '../lib/session.server';
import type { Route } from './+types/api.meetings.token';

// Seconds a token is valid for joining. People already in the meeting stay.
export const TTL = 600;

export async function action({ request, params }: Route.ActionArgs) {
  if (request.method !== 'POST') return data({ error: 'use POST' }, { status: 405 });
  // purpleume:excerpt start
  const room = roomOf(params.id);
  if (!room) return data({ error: 'no such meeting' }, { status: 404 });
  // Who: the attendee in the signed session cookie, only for this meeting.
  const attendee = await attendeeOf(request, params.id);
  if (!attendee) return data({ error: 'enter your name for this meeting first' }, { status: 401 });

  const token = accessToken().mint({
    // Both from the server: the room from the signed meeting id, the
    // identity from the signed session cookie.
    room,
    identity: attendee.identity,
    name: attendee.name,
    ttl: TTL,
    // Written out: a token without grants allows everything. Screen share
    // needs 'screen' in sources; nobody here sends messages.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false },
  });
  return data({ token }, { headers: { 'cache-control': 'no-store' } });
  // purpleume:excerpt end
}

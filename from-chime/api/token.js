// POST /api/token {"meeting", "name", "viewer"?, "seat"?}: a connection token
// for one meeting.
//
// Before, this endpoint (often a Lambda function behind API Gateway) called
// CreateMeeting and CreateAttendee with AWS credentials and returned both
// responses, and the browser built a meeting session from them. Now it signs
// one purpleUMe token locally: no AWS call, no meeting to create, nothing to
// delete afterwards.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same POST.
import { randomUUID } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

import { fromChimeAttendee } from './_capabilities.js';
import { ROOM_RE, allow, clientIp, identityOf, json, seatFor } from './_lib.js';

export const NAME_MAX = 40;

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  // Signed locally with a key derived from the secret: no request to purpleUMe.
  return (tokens ??= new AccessToken({ apiSecret }));
}

/**
 * What the Chime version passed to CreateMeeting and CreateAttendee, unchanged:
 * the meeting by your own id, and the attendee's capabilities. Viewers
 * receive everything and send nothing.
 */
export function attendeeFor(meeting, viewer) {
  return {
    externalMeetingId: meeting,
    capabilities: viewer
      ? { Audio: 'Receive', Video: 'Receive', Content: 'Receive' }
      : { Audio: 'SendReceive', Video: 'SendReceive', Content: 'SendReceive' },
  };
}

/** The checked input, or an error message. */
export function parse(body) {
  const meeting = typeof body?.meeting === 'string' ? body.meeting.trim().toLowerCase() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!ROOM_RE.test(meeting)) return { error: 'meeting: 3 to 64 lowercase letters, digits or dashes' };
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  return { meeting, name, viewer: body.viewer === true, seat: body.seat ?? undefined };
}

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);

  const signer = accessToken();
  if (!signer) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  }

  const input = parse(await request.json().catch(() => null));
  if (input.error) return json({ error: input.error }, 400);

  // Anyone who can open the page gets a token here. In your application,
  // keep the sign-in check your Chime join handler had in front of it.
  const kind = input.viewer ? 'viewer' : 'user';
  const kept = input.seat === undefined ? null : identityOf(input.meeting, input.seat);
  if (input.seat !== undefined && (!kept || !kept.startsWith(`${kind}-`))) return json({ error: 'seat: not for this meeting' }, 400);
  // Was: ExternalUserId on CreateAttendee. The identity is your id for the user.
  const identity = kept ?? `${kind}-${randomUUID()}`;

  // purpleume:excerpt start
  // Was:
  //   const { Meeting } = await chime.send(new CreateMeetingCommand({
  //     ClientRequestToken: randomUUID(), ExternalMeetingId: meeting, MediaRegion: 'us-east-1' }));
  //   const { Attendee } = await chime.send(new CreateAttendeeCommand({
  //     MeetingId: Meeting.MeetingId, ExternalUserId: identity, Capabilities }));
  //   return { Meeting, Attendee };
  const { room, grants, dropped } = fromChimeAttendee(attendeeFor(input.meeting, input.viewer));
  if (dropped.length) console.warn(`not in a purpleUMe token: ${dropped.join(', ')}`);

  const token = signer.mint({
    room, // the meeting: it starts when the first person joins, ends with the last
    identity,
    name: input.name, // shown to the others; Chime only had ExternalUserId
    ttl: 600, // seconds to join; people already in the meeting stay connected
    grants, // { publish, subscribe, sources: ['microphone', 'camera', 'screen'], message }
  });
  // One token instead of the Meeting and Attendee objects: the region and the
  // media servers are found from it by Room.connect.
  return json({ token, identity, seat: seatFor(room, identity) });
  // purpleume:excerpt end
}

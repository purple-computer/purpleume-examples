// Your Chime join handler decided two things for each attendee: which meeting
// (ExternalMeetingId on CreateMeeting) and what they may send and receive
// (Capabilities on CreateAttendee). Keep the code that decides them and
// translate its result here, so the rules of who may do what stay where they
// were. Vercel does not turn files whose name starts with "_" into functions.

// The three kinds of media of a Chime attendee, and the purpleUMe source each
// one publishes. Content is the screen share.
const KINDS = { Audio: 'microphone', Video: 'camera', Content: 'screen' };
const VALUES = ['SendReceive', 'Send', 'Receive', 'None'];

// Room names: 1 to 128 characters of A-Z a-z 0-9 _ . : -
const ROOM_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

/**
 * Translates what your handler passed to CreateMeeting and CreateAttendee
 * into the room and the grants of a purpleUMe token.
 *
 *   externalMeetingId  your id of the meeting: it becomes the room name
 *   capabilities       { Audio, Video, Content }: SendReceive, Send, Receive or None.
 *                      Left out, Chime allows SendReceive for all three
 *
 * Returns `{ room, grants, dropped }`. `dropped` names what a purpleUMe token
 * cannot say, so that you can see in the logs what changes.
 */
export function fromChimeAttendee({ externalMeetingId, capabilities, mediaRegion } = {}) {
  if (typeof externalMeetingId !== 'string' || !ROOM_RE.test(externalMeetingId)) {
    throw new Error('externalMeetingId: 1 to 128 characters of A-Z a-z 0-9 _ . : - (it becomes the room name)');
  }
  const caps = { Audio: 'SendReceive', Video: 'SendReceive', Content: 'SendReceive', ...(capabilities ?? {}) };
  const dropped = [];
  const sources = [];
  const receives = [];
  for (const [kind, source] of Object.entries(KINDS)) {
    const value = caps[kind];
    if (!VALUES.includes(value)) throw new Error(`capabilities.${kind}: one of ${VALUES.join(', ')}`);
    if (value === 'SendReceive' || value === 'Send') sources.push(source);
    receives.push(value === 'SendReceive' || value === 'Receive');
  }
  // purpleUMe subscribes to everything or nothing. Receiving only some kinds
  // (say audio but not video) becomes receiving all of them: leave the tracks
  // you do not want unattached in the page.
  const subscribe = receives.some(Boolean);
  if (subscribe && !receives.every(Boolean)) dropped.push('capabilities: receive by kind (subscribes to all)');
  // MediaRegion picked an AWS Region for the meeting. A token without a region
  // is for "global": purpleUMe places the room.
  if (mediaRegion) dropped.push(`mediaRegion: ${mediaRegion}`);
  return {
    room: externalMeetingId,
    grants: {
      publish: sources.length > 0,
      subscribe,
      sources,
      // Data messages were not part of Chime's capabilities: everyone could
      // send them. Written out here; set it to false for viewers who must not.
      message: true,
    },
    dropped,
  };
}

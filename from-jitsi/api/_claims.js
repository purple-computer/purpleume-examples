// Your Jitsi setup signed a JWT for Prosody (HS256, with the app secret of
// your Jitsi deployment): the room, the user in `context.user` with the
// moderator flag, and `context.features`. Keep the code that decides those
// claims and translate its result here, so who may enter which room and who
// moderates stay where they were. Vercel does not turn files whose name
// starts with "_" into functions.

// Room names: 1 to 128 characters of A-Z a-z 0-9 _ . : -
const ROOM_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
// Identities: 1 to 128 characters of A-Z a-z 0-9 _ . : @ -
const IDENTITY_RE = /^[A-Za-z0-9_.:@-]{1,128}$/;

// Jitsi features that ran on your own servers (Jibri, the transcriber, the
// SIP gateway). A purpleUMe token has no place for them: a program of yours
// joins the room instead.
const SERVER_FEATURES = ['recording', 'livestreaming', 'transcription', 'outbound-call', 'sip-outbound-call'];

/** Jitsi writes flags as true or as the string "true". */
const on = (v) => v === true || v === 'true';

/**
 * Translates the claims of a Jitsi JWT into what a purpleUMe token needs.
 *
 * Returns `{ room, identity, name, moderator, metadata, grants, dropped }`.
 * `dropped` names what has no place in a purpleUMe token, so that you can
 * see in the logs what to rebuild elsewhere.
 */
export function fromJitsiClaims(claims) {
  const c = claims ?? {};
  if (c.room === '*' || typeof c.room !== 'string' || !ROOM_RE.test(c.room)) {
    // A Jitsi token could allow every room ("*"). A purpleUMe token is always for one.
    throw new Error('room: one room name of 1 to 128 characters of A-Z a-z 0-9 _ . : -');
  }
  const user = c.context?.user ?? {};
  if (typeof user.id !== 'string' || !IDENTITY_RE.test(user.id)) {
    throw new Error('context.user.id: 1 to 128 characters of A-Z a-z 0-9 _ . : @ - (it becomes the identity)');
  }
  const features = c.context?.features ?? {};
  const dropped = [];
  // Screen sharing was on unless the features said "false".
  const screen = features['screen-sharing'] === undefined || on(features['screen-sharing']);
  for (const f of SERVER_FEATURES) if (on(features[f])) dropped.push(`features.${f}`);
  if (user.email) dropped.push('context.user.email'); // keep it in your database, not in a token others can see
  const moderator = on(user.moderator);
  // The name and metadata travel with the participant to everyone in the room.
  const metadata = JSON.stringify({ role: moderator ? 'moderator' : 'participant', ...(user.avatar ? { avatar: String(user.avatar) } : {}) });
  return {
    room: c.room,
    identity: user.id,
    name: typeof user.name === 'string' && user.name ? user.name.slice(0, 128) : undefined,
    moderator,
    metadata,
    grants: {
      publish: true,
      subscribe: true,
      sources: screen ? ['camera', 'microphone', 'screen'] : ['camera', 'microphone'],
      // Chat went over XMPP, open to everyone in the conference.
      message: true,
    },
    dropped,
  };
}

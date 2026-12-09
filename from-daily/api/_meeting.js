// Daily meeting token properties, turned into a purpleUMe token.
//
// Before, your server called POST https://api.daily.co/v1/meeting-tokens with
// { properties: { room_name, user_name, user_id, is_owner, exp, ... } }, after
// creating the room with POST /v1/rooms. Keep the code that decides those
// properties for each person, and pass its result here. Vercel does not turn
// files whose name starts with "_" into functions.

// Daily's names for what may be sent -> purpleUMe's sources.
const CAN_SEND = { video: 'camera', audio: 'microphone', screenVideo: 'screen' };

/**
 * Returns `{ mint, owner, join, notBefore, dropped }`:
 * - `mint`: the options of AccessToken.mint (room, identity, name, ttl, grants),
 * - `owner`: is_owner or permissions.canAdmin; the owner's powers become
 *   routes on your server (see api/eject.js), not something the token allows,
 * - `join`: start_video_off and start_audio_off, for the page to follow,
 * - `notBefore`: nbf in Unix seconds, if any: do not hand out the token before then,
 * - `dropped`: properties that have no place in a purpleUMe token.
 */
export function fromMeetingTokenProperties(properties, { now = Date.now() / 1000, identity } = {}) {
  const p = properties ?? {};
  if (typeof p.room_name !== 'string' || p.room_name === '') {
    throw new Error('room_name is required: a purpleUMe token is always for one room');
  }
  const dropped = [];
  const grants = { publish: true, subscribe: true, message: true };

  // enable_screenshare (default true), or the newer permissions.canSend.
  let sources = p.enable_screenshare === false ? ['camera', 'microphone'] : ['camera', 'microphone', 'screen'];
  const canSend = p.permissions?.canSend;
  if (canSend === false) grants.publish = false;
  else if (Array.isArray(canSend)) {
    sources = [];
    for (const s of canSend) {
      if (CAN_SEND[s]) sources.push(CAN_SEND[s]);
      else dropped.push(`permissions.canSend: ${s}`); // screenAudio, customVideo, customAudio
    }
  }
  if (grants.publish) grants.sources = sources;

  // exp is a time; ttl is a duration. Daily tokens without exp did not expire;
  // purpleUMe tokens always do (the default here is 10 minutes, enough to join).
  let ttl = 600;
  if (typeof p.exp === 'number') ttl = Math.round(p.exp - now);
  if (ttl < 60) throw new Error('exp is less than a minute away');
  ttl = Math.min(ttl, 86_400);

  for (const f of ['eject_at_token_exp', 'eject_after_elapsed']) if (p[f]) dropped.push(f); // your server removes people instead
  if (p.permissions?.hasPresence === false) dropped.push('permissions.hasPresence'); // every participant is listed in the room
  for (const f of ['enable_recording', 'start_cloud_recording', 'enable_live_captions_ui', 'lang', 'redirect_on_meeting_exit']) {
    if (p[f] !== undefined) dropped.push(f);
  }

  return {
    mint: {
      room: p.room_name,
      // user_id is your id for the person; it becomes the identity.
      identity: typeof p.user_id === 'string' && p.user_id ? p.user_id : identity,
      name: p.user_name,
      ttl,
      grants,
    },
    owner: p.is_owner === true || p.permissions?.canAdmin === true || (Array.isArray(p.permissions?.canAdmin) && p.permissions.canAdmin.length > 0),
    join: { video: p.start_video_off !== true, audio: p.start_audio_off !== true },
    notBefore: typeof p.nbf === 'number' ? p.nbf : undefined,
    dropped,
  };
}

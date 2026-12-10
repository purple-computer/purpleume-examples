// The camera angles of the match, shared by the server and stream-keys.mjs.

// The WHIP endpoint of the region in the token. During the beta: global.
export const WHIP_URL = 'https://global.rtc.purpleume.com/whip';

/**
 * ANGLES="main:Main stand,goal-a:Behind goal A" -> [{ id: 'main', identity: 'angle-main', label: 'Main stand' }, ...].
 * Ids are lower-case letters, digits and dashes; the label is what viewers see.
 */
export function parseAngles(text) {
  const angles = [];
  for (const item of (text ?? '').split(',')) {
    const i = item.indexOf(':');
    const id = (i < 0 ? item : item.slice(0, i)).trim();
    const label = (i < 0 ? id : item.slice(i + 1)).trim() || id;
    if (/^[a-z0-9][a-z0-9-]{0,30}$/.test(id) && !angles.some((a) => a.id === id)) angles.push({ id, identity: `angle-${id}`, label: label.slice(0, 40) });
  }
  return angles;
}

// purpleume:excerpt start
/**
 * What one OBS camera may send. Only the sound camera (SOUND_ANGLE, the one
 * with the commentary or the crowd microphone) may send its sound: the other
 * cameras' sound sections are answered inactive and never reach viewers, so
 * switching angles never changes what they hear.
 */
export function angleGrants(angle, soundAngle) {
  return {
    publish: true,
    subscribe: false,
    sources: angle.id === soundAngle ? ['camera', 'microphone'] : ['camera'],
    message: false,
  };
}

/** The stream key of one OBS camera: checked on every connect, so it lasts the match plus a margin. */
export function streamKey(signer, { room, angle, soundAngle, hours, maxResolution }) {
  return signer.mint({
    room,
    identity: angle.identity,
    name: angle.label,
    ttl: Math.min(hours, 24) * 3600,
    maxResolution,
    grants: angleGrants(angle, soundAngle),
  });
}
// purpleume:excerpt end

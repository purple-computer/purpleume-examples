// The cameras of the production, shared by the server and stream-keys.mjs.

// The WHIP endpoint of the region in the token. During the beta: global.
export const WHIP_URL = 'https://global.rtc.purpleume.com/whip';
/** An OBS camera publishes its picture and its sound and receives nothing. */
export const CAMERA_GRANTS = { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false };

/**
 * CAMERAS="wide:Wide shot,close:Close-up" -> [{ id: 'wide', identity: 'cam-wide', label: 'Wide shot' }, ...].
 * Ids are lower-case letters, digits and dashes; the label is what the pages show.
 */
export function parseCameras(text) {
  const cameras = [];
  for (const item of (text ?? '').split(',')) {
    const i = item.indexOf(':');
    const id = (i < 0 ? item : item.slice(0, i)).trim();
    const label = (i < 0 ? id : item.slice(i + 1)).trim() || id;
    if (/^[a-z0-9][a-z0-9-]{0,30}$/.test(id) && !cameras.some((c) => c.id === id)) cameras.push({ id, identity: `cam-${id}`, label: label.slice(0, 40) });
  }
  return cameras;
}

// purpleume:excerpt start
/**
 * The stream key of one OBS instance: a token that publishes into the room as
 * cam-<id>. OBS sends it as the Bearer Token on every connect, and it is
 * checked only then, so it lives for the whole production plus a margin for
 * reconnects (24 hours at most). Every camera has its own identity: two OBS
 * instances with the same key would replace each other.
 */
export function streamKey(signer, { room, camera, hours, maxResolution }) {
  return signer.mint({
    room,
    identity: camera.identity,
    name: camera.label,
    ttl: Math.min(hours, 24) * 3600,
    maxResolution, // the same in every token of the room
    grants: CAMERA_GRANTS,
  });
}
// purpleume:excerpt end

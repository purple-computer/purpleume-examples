// The parts of the page that need no browser, so the tests can run them in Node.

// The same room names the token function accepts.
const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
const NAME_MAX = 40;

/**
 * A link that opens straight into the call: /?room=lobby&name=Ana&join=auto,
 * with &watch=1 to join without camera and microphone. Returns the room, the
 * name and watch to join with on load, or null for the normal page with a
 * Join button. Only names, never a token, go in the link.
 */
export function autoJoinFrom(search) {
  const q = new URLSearchParams(search);
  if (q.get('join') !== 'auto') return null;
  const room = (q.get('room') ?? '').trim().toLowerCase();
  const name = (q.get('name') ?? '').trim();
  // eslint-disable-next-line no-control-regex
  if (!ROOM_RE.test(room) || !name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) return null;
  return { room, name, watch: q.get('watch') === '1' };
}

/** The banner's text for the number of elements the browser refused to play; '' hides it. */
export function bannerText(blocked) {
  if (blocked <= 0) return '';
  return blocked === 1 ? 'Your browser paused the sound of the call.' : `Your browser paused ${blocked} sounds of the call.`;
}

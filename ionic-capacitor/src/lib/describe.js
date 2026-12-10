// What to tell the person when something goes wrong.

const HINTS = {
  device_permission_denied: 'Allow the camera and microphone for this app in the system settings, then join again.',
  device_not_found: 'No camera or microphone was found.',
  unauthorized: 'The token was refused: check the API key secret of the token server.',
  limit_exceeded: 'The room is full for this plan.',
  connection_failed: 'Could not reach purpleUMe. Check the network, then join again.',
};

/** Text for an error of the SDK (a PurpleumeError has a code) or of the token request. */
export function describe(err) {
  const code = err?.code;
  if (code && HINTS[code]) return HINTS[code];
  if (code) return `${code}: ${err.message}`;
  return String(err?.message ?? err);
}

/** Text for the end of a call, from the disconnected event. */
export function endedText(reason) {
  switch (reason) {
    case 'client_initiated':
      return 'You left the call.';
    case 'kicked':
      return 'You were removed from the call.';
    case 'room_closed':
      return 'The call was closed.';
    case 'replaced':
      return 'You joined this call from somewhere else.';
    default:
      return `The call ended: ${reason}.`;
  }
}

const ROOM = /^[A-Za-z0-9_-]{1,64}$/;

/** Checks the join form before anything is sent. Returns an error text or ''. */
export function checkJoin({ name, room, passcode }) {
  if (!name.trim()) return 'Type your name.';
  if (!ROOM.test(room)) return 'Room: letters, digits, - and _, up to 64.';
  if (!passcode) return 'Type the passcode.';
  return '';
}

/** The other camera: front and back on a phone. */
export const otherFacing = (facing) => (facing === 'user' ? 'environment' : 'user');

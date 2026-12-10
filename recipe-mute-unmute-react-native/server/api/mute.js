// POST /api/mute: a host mutes someone's microphone or camera, or lifts that
// mute.
//
// Request:  Authorization: Bearer <HOST_PASSCODE>
//           {"room": "...", "identity": "user-...", "source": "microphone" | "camera", "muted": true | false}
// Answer:   204, nothing in the body.
//
// A mute from the server holds for that identity and source until the room
// closes, even if they publish again or rejoin. The muted person's app sees
// it as `mutedByServer` and cannot unmute; only this route can, with
// "muted": false.
import { handleMute } from '../lib/mute.js';

export function POST(request) {
  return handleMute(request);
}

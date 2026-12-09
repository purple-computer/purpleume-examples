import { mute } from '../../../lib/rooms';

// POST /api/rooms/:id/mute { identity, muted }: the host mutes or unmutes a
// speaker's microphone. The speaker cannot unmute it themselves.
export default defineAudioRoomsHandler(async (event) => {
  const room = await hostRoom(event);
  const body = await hostRequest(event);
  const identity = targetIdentity(room, body);
  await mute(usePurpleume(), room, identity, body.muted !== false);
  setResponseStatus(event, 204);
  return null;
});

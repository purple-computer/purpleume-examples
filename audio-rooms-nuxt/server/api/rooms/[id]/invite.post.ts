import { invite } from '../../../lib/rooms';

// POST /api/rooms/:id/invite { identity }: the host invites a listener to speak.
export default defineAudioRoomsHandler(async (event) => {
  const room = await hostRoom(event);
  const body = await hostRequest(event);
  const identity = targetIdentity(room, body);
  await invite(useStore(), usePurpleume(), room, identity);
  setResponseStatus(event, 204);
  return null;
});

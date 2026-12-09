import { endRoom } from '../../../lib/rooms';

// POST /api/rooms/:id/end: the host ends the room. purpleUMe disconnects
// everyone, and the room leaves the list.
export default defineAudioRoomsHandler(async (event) => {
  const room = await hostRoom(event);
  await endRoom(useStore(), usePurpleume(), room);
  setResponseStatus(event, 204);
  return null;
});

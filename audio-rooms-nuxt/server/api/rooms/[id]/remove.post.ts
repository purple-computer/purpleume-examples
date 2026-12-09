import { removeFromRoom } from '../../../lib/rooms';

// POST /api/rooms/:id/remove { identity }: the host removes someone from the
// room for good.
export default defineAudioRoomsHandler(async (event) => {
  const room = await hostRoom(event);
  const body = await hostRequest(event);
  const identity = targetIdentity(room, body);
  await removeFromRoom(useStore(), usePurpleume(), room, identity);
  setResponseStatus(event, 204);
  return null;
});

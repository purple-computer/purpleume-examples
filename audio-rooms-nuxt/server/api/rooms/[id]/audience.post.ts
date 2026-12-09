import { moveToAudience } from '../../../lib/rooms';

// POST /api/rooms/:id/audience { identity }: the host moves a speaker back to
// the audience. Their page rejoins with a listener token.
export default defineAudioRoomsHandler(async (event) => {
  const room = await hostRoom(event);
  const body = await hostRequest(event);
  const identity = targetIdentity(room, body);
  await moveToAudience(useStore(), usePurpleume(), room, identity);
  setResponseStatus(event, 204);
  return null;
});

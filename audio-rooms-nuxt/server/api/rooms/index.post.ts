import { cleanTopic } from '../../lib/identity';
import { newRoomId } from '../../lib/store';

// POST /api/rooms { topic }: opens a room with the visitor as its host. Only
// the application's record is made here: the purpleUMe room starts when the
// host joins with a token for its name.
export default defineAudioRoomsHandler(async (event) => {
  const me = requireSession(event);
  await limit(event, me.identity, 'create', 10, 3600);
  const body = await readBody<{ topic?: unknown }>(event).catch(() => null);
  const topic = cleanTopic(body?.topic);
  if (!topic) throw new HttpAnswer(400, 'enter a topic');
  const room = { id: newRoomId(topic), topic, host: me.identity, hostName: me.name, createdAt: Date.now() };
  await useStore().createRoom(room);
  setResponseStatus(event, 201);
  return { id: room.id };
});

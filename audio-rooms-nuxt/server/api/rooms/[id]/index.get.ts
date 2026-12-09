// GET /api/rooms/:id: the room's topic and host, and the visitor's role in it.
export default defineAudioRoomsHandler(async (event) => {
  const room = await roomOf(event);
  const me = session(event);
  return {
    id: room.id,
    topic: room.topic,
    host: room.host,
    hostName: room.hostName,
    me: me ? { identity: me.identity, name: me.name, role: await useStore().role(room, me.identity) } : null,
  };
});

// GET /api/rooms: the open rooms with their topic and who is on stage, for the
// list page (rendered on the server with useFetch).
export default defineAudioRoomsHandler(async () => {
  const store = useStore();
  const rooms = await store.listRooms();
  return Promise.all(
    rooms.map(async (room) => ({
      id: room.id,
      topic: room.topic,
      speakers: (await store.speakers(room)).map((p) => p.name),
    })),
  );
});

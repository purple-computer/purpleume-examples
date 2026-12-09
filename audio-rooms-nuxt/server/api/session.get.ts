// GET /api/session: the visitor's name, or null before they chose one.
export default defineAudioRoomsHandler(async (event) => {
  const me = session(event);
  return { name: me?.name ?? null };
});

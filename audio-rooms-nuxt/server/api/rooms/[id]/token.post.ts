// POST /api/rooms/:id/token: a token for this room with the visitor's role:
// host, speaker or listener. The page asks again after an invitation, after
// being moved back to the audience, and when the SDK reconnects (getToken).
export default defineAudioRoomsHandler(async (event) => {
  const me = requireSession(event);
  await limit(event, me.identity, 'token', 30, 60);
  const room = await roomOf(event);
  const store = useStore();
  const role = await store.role(room, me.identity);
  if (role === 'removed') throw new HttpAnswer(403, 'the host removed you from this room');
  await store.seen(room.id, { identity: me.identity, name: me.name, role });
  return { token: mint(room, me.identity, me.name, role), role };
});

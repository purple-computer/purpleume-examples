// POST /api/leave: out of the queue and out of the current match, before
// looking for the next person or stopping.
export default defineRandomChatHandler(async (event) => {
  const id = visitorId(event, false);
  if (id) await useStore().leave(id);
  setResponseStatus(event, 204);
  return null;
});

import { removeAndBan } from '../lib/moderation';

// POST /api/report: the visitor reports the person they are talking to. The
// server knows who that is from the match, so the browser sends nothing: it
// cannot report someone it was not paired with.
export default defineRandomChatHandler(async (event) => {
  const id = visitorId(event, false);
  if (!id) throw new HttpAnswer(404, 'no match');
  await limit(event, id, 'report', 5, 600);

  const store = useStore();
  const call = await store.call(id);
  if (!call) throw new HttpAnswer(404, 'no match');

  // Out of matching for a day (with their IP address when it is known), and
  // out of the room now.
  await removeAndBan(store, usePurpleume(), call.room, call.peer, call.peerIp);

  // A real service keeps reports in a database and reviews them. Here they
  // go to the log.
  console.log(JSON.stringify({ event: 'report', room: call.room, reporter: id, reported: call.peer }));
  setResponseStatus(event, 204);
  return null;
});

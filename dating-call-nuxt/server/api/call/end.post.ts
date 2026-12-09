import { peerOf } from '../../lib/store';
import { view } from '../../lib/view';

// POST /api/call/end { "id": "call-..." }: cancel (the caller, while it
// rings), decline (the person called, while it rings) or hang up. The other
// side learns it from GET /api/call, or from the room when they are in it.
export default defineCallHandler(async (event) => {
  const me = requireUser(event);
  const id = await readCallId(event);
  const store = useStore();
  const call = await store.get(id);
  if (!call || !peerOf(call, me.id)) throw new HttpAnswer(404, 'no such call');
  if (call.state === 'ended') return { call: view(call, me) };

  const reason = call.state === 'active' ? 'hung_up' : call.caller === me.id ? 'canceled' : 'declined';
  return { call: view(await store.end(id, reason, me.id), me) };
});

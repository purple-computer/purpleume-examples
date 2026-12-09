import { view } from '../../lib/view';

// POST /api/call/accept { "id": "call-..." }: the person called answers. Only
// they can, and only while it rings.
export default defineCallHandler(async (event) => {
  const me = requireUser(event);
  const id = await readCallId(event);
  const call = await useStore().accept(id, me.id);
  if (!call) throw new HttpAnswer(409, 'the call is no longer ringing');
  return { call: view(call, me) };
});

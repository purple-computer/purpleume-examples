import { reportCall } from '../lib/moderation';

// POST /api/report { "id": "call-..." }: the user reports the person they are
// (or just were) in a call with. The server takes that person from the call,
// not from the browser, so nobody can report someone they did not talk to.
export default defineCallHandler(async (event) => {
  const me = requireUser(event);
  await limit(event, me.id, 'report', 5, 600);
  const id = await readCallId(event);
  if (!(await reportCall(useStore(), usePurpleume(), id, me.id))) throw new HttpAnswer(404, 'no such call');
  setResponseStatus(event, 204);
  return null;
});

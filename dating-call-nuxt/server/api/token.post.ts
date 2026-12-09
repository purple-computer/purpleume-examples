// POST /api/token { "id": "call-..." }: a connection token for the room of a
// call. Only the two people in the call get one, and only once it has been
// answered. The SDK asks again (getToken) when it has to reconnect.
export default defineCallHandler(async (event) => {
  const me = requireUser(event);
  await limit(event, me.id, 'token', 30, 60);
  const id = await readCallId(event);

  const call = await useStore().get(id);
  if (!call || (call.caller !== me.id && call.callee !== me.id)) throw new HttpAnswer(404, 'no such call');
  if (call.state !== 'active') throw new HttpAnswer(409, `the call is ${call.state}`);
  return { token: mint(call.id, me) };
});

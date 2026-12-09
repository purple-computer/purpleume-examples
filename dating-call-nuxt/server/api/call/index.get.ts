import { view } from '../../lib/view';

// GET /api/call: the signed-in user's latest call. The page asks once a
// second, which is also how the server knows the user is still there and how
// a call rings on the other side.
export default defineCallHandler(async (event) => {
  const me = requireUser(event);
  await limit(event, me.id, 'poll', 150, 60);
  return { call: view(await useStore().poll(me.id), me) };
});

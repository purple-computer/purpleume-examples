import { areMatched } from '../../lib/users';
import { view } from '../../lib/view';

// POST /api/call { "to": "sam" }: calls someone the user is matched with.
// The server makes a new room for the call; the browser never picks one.
export default defineCallHandler(async (event) => {
  const me = requireUser(event);
  await limit(event, me.id, 'call', 10, 60);

  const body = await readBody(event).catch(() => null);
  const to = typeof body?.to === 'string' ? body.to : '';
  // Your matching decides who may call whom.
  if (!areMatched(me.id, to)) throw new HttpAnswer(403, 'you can only call your matches');

  const result = await useStore().start(me.id, to);
  if (!result.ok) throw new HttpAnswer(409, result.reason);
  return { call: view(result.call, me) };
});

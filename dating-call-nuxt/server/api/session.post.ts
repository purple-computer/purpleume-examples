import { signInAs } from '../lib/session';

// POST /api/session { "user": "alex" }: the stand-in sign-in.
export default defineCallHandler(async (event) => {
  const body = await readBody(event).catch(() => null);
  const user = signInAs(event, typeof body?.user === 'string' ? body.user : '');
  if (!user) throw new HttpAnswer(404, 'no such user');
  return { user };
});

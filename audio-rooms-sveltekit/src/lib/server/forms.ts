// The name form, shared by the rooms list and a room's page: a stand-in for
// your sign-in that keeps a random id and the name in cookies.
import { fail, type Cookies } from '@sveltejs/kit';

import { startSession } from './app.ts';
import { cleanName } from './identity.ts';

export async function saveName({ request, cookies }: { request: Request; cookies: Cookies }) {
  const name = cleanName((await request.formData()).get('name'));
  if (!name) return fail(400, { error: 'enter a name' });
  return { name: startSession(cookies, name).name };
}

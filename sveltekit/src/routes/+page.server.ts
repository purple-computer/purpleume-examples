// The join form: a form action that "signs in" with a name (a signed cookie)
// and opens the call page. Replace it with your own sign-in.
import { fail, redirect } from '@sveltejs/kit';
import { PURPLEUME_API_SECRET } from '$app/env/private';

import { ROOM_RE } from '#lib/server/rooms.ts';
import { COOKIE, MAX_AGE, cleanName, newUser, sign } from '#lib/server/session.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => ({
  name: locals.user?.name ?? '',
  room: url.searchParams.get('room') ?? 'lobby',
  left: url.searchParams.get('left'),
});

export const actions: Actions = {
  default: async ({ request, cookies, locals }) => {
    const form = await request.formData();
    const room = String(form.get('room') ?? '').trim().toLowerCase();
    const name = cleanName(form.get('name'));
    if (!ROOM_RE.test(room)) return fail(400, { room, error: 'Room: 3 to 40 lowercase letters, digits or dashes' });
    if (!name) return fail(400, { room, error: 'Name: 1 to 40 characters' });
    if (!PURPLEUME_API_SECRET) return fail(500, { room, error: 'Set PURPLEUME_API_SECRET on the server' });
    // Keep the id across visits; a new name only changes the label.
    const user = { id: locals.user?.id ?? newUser(name).id, name };
    cookies.set(COOKIE, sign(PURPLEUME_API_SECRET, user), { path: '/', httpOnly: true, sameSite: 'lax', maxAge: MAX_AGE });
    redirect(303, `/call/${room}`);
  },
};

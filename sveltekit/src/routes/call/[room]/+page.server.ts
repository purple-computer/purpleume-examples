// The call page needs a signed-in user and a room they may enter. The token
// itself comes from /api/token, in the browser.
import { error, redirect } from '@sveltejs/kit';

import { mayEnter } from '#lib/server/rooms.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, params }) => {
  if (!locals.user) redirect(303, `/?room=${encodeURIComponent(params.room)}`);
  if (!mayEnter(locals.user, params.room)) error(404, 'No such room');
  return { room: params.room, name: locals.user.name };
};

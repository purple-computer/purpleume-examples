// /m/<id>: the meeting link. An id this server did not make is a 404 here, and
// the token endpoint checks it again, since that check is the one that matters.
import { randomUUID } from 'node:crypto';
import { error, fail } from '@sveltejs/kit';

import { apiSecret } from '#lib/server/config.ts';
import { roomOf } from '#lib/server/meetings.ts';
import { COOKIE, SESSION_SECONDS, seal } from '#lib/server/session.ts';
import { cleanName } from '#lib/server/text.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
  if (!roomOf(apiSecret(), params.id)) error(404, 'No such meeting');
  return { id: params.id };
};

export const actions: Actions = {
  // The lobby's form: anyone with the link enters a name. The server makes the
  // identity and keeps it, with the meeting, in a signed cookie: the same
  // person after a reload, and nobody can pick someone else's.
  default: async ({ params, request, cookies }) => {
    const secret = apiSecret();
    if (!roomOf(secret, params.id)) error(404, 'No such meeting');
    const name = cleanName((await request.formData()).get('name'));
    if (!name) return fail(400, { error: 'enter your name' });
    const attendee = { meeting: params.id, identity: `u-${randomUUID()}`, name };
    cookies.set(COOKIE, seal(secret, attendee), { path: '/', httpOnly: true, sameSite: 'lax', maxAge: SESSION_SECONDS });
    return { joined: true };
  },
};

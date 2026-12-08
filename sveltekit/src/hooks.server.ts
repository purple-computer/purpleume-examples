import type { Handle } from '@sveltejs/kit/hooks';
import { PURPLEUME_API_SECRET } from '$app/env/private';

import { COOKIE, verify } from '#lib/server/session.ts';

// Runs for every request: puts the signed-in user, if any, in event.locals.
export const handle: Handle = async ({ event, resolve }) => {
  event.locals.user = PURPLEUME_API_SECRET ? verify(PURPLEUME_API_SECRET, event.cookies.get(COOKIE)) : null;
  return resolve(event);
};

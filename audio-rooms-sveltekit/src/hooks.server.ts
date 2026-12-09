import type { Handle } from '@sveltejs/kit/hooks';

import { session } from '#lib/server/app.ts';

// Runs for every request: puts the visitor, if they chose a name, in
// event.locals.me. Replace session() with your own sign-in.
export const handle: Handle = async ({ event, resolve }) => {
  event.locals.me = session(event.cookies);
  return resolve(event);
};

import type { Handle } from '@sveltejs/kit/hooks';

import { sessionOf } from '#lib/server/context.ts';

// Runs for every request: puts the visitor's session from the signed cookie
// in event.locals, for the page's load, the routes and the actions.
export const handle: Handle = async ({ event, resolve }) => {
  event.locals.session = sessionOf(event.cookies);
  return resolve(event);
};

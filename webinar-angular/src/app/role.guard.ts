import { inject } from '@angular/core';
import { type CanMatchFn, Router } from '@angular/router';

import type { Role } from './qa';
import { WebinarApi, homeOf } from './webinar-api';

/**
 * Lets a route match only for a visitor with this role. Without a session the
 * visitor goes to the join form; with the other role, to their own page.
 * A guard only picks the screen: an attendee who reached the stage page some
 * other way still holds a token that cannot publish.
 */
export function roleGuard(role: Role): CanMatchFn {
  return async () => {
    const router = inject(Router);
    const session = await inject(WebinarApi).session();
    if (!session) return router.createUrlTree(['/']);
    return session.role === role ? true : router.parseUrl(homeOf(session.role));
  };
}

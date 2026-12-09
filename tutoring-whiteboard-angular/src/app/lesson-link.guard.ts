import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';

import { linkFromFragment } from './lesson-api';

/**
 * /lesson needs a lesson link in the fragment (#lesson=...). Without one, or
 * with a malformed one, go back to the start page. The server checks the
 * signature and the expiry when the page asks for a token.
 */
export const lessonLinkGuard: CanActivateFn = (route) =>
  linkFromFragment(route.fragment) ? true : inject(Router).createUrlTree(['/']);

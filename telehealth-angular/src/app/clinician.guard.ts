// The clinic routes ask the server whether this browser is signed in as a
// clinician. The guard only decides what the page shows: every clinic
// function checks the cookie again.
import { HttpClient } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { catchError, map, of } from 'rxjs';

export const clinicianGuard: CanActivateFn = () => {
  const router = inject(Router);
  return inject(HttpClient)
    .get<{ clinician: boolean }>('/api/clinic/me')
    .pipe(
      map((me) => me.clinician || router.createUrlTree(['/clinic/sign-in'])),
      catchError(() => of(router.createUrlTree(['/clinic/sign-in']))),
    );
};

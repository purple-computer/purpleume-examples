import { inject } from '@angular/core';
import { Router, type Routes } from '@angular/router';

import { RulesComponent, agreed } from './rules';

// /chat is a real path: on Vercel, vercel.json sends it to index.html; on
// Render and on your computer, server/index.ts does. A functional guard sends
// visitors who have not accepted the rules back to them, and the chat view is
// loaded only then.
export const routes: Routes = [
  { path: '', component: RulesComponent },
  {
    path: 'chat',
    canActivate: [() => agreed() || inject(Router).createUrlTree(['/'])],
    loadComponent: () => import('./chat').then((m) => m.ChatComponent),
  },
  { path: '**', redirectTo: '' },
];

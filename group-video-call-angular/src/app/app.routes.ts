import type { Routes } from '@angular/router';

import { HomeComponent } from './home';

// /m/:id is a real path: on Vercel, vercel.json sends it to index.html; on
// Render and on your computer, server/index.ts does. The meeting view is
// loaded only when a meeting link is opened.
export const routes: Routes = [
  { path: '', component: HomeComponent },
  { path: 'm/:id', loadComponent: () => import('./meeting').then((m) => m.MeetingComponent) },
  { path: '**', redirectTo: '' },
];

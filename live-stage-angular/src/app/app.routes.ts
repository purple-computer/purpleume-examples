import type { Routes } from '@angular/router';

import { WatchComponent } from './watch';

// /host is a real path: on Vercel, vercel.json sends it to index.html; on
// Render and on your computer, server/index.ts does. Viewers never load the
// host's page.
export const routes: Routes = [
  { path: '', component: WatchComponent },
  { path: 'host', loadComponent: () => import('./host').then((m) => m.HostComponent), title: 'Live stage: host' },
  { path: '**', redirectTo: '' },
];

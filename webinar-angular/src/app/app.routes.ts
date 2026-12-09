import type { Routes } from '@angular/router';

import { JoinComponent } from './join';
import { roleGuard } from './role.guard';

// /stage, /watch and /report are real paths: on Vercel, vercel.json sends them
// to index.html; on Render and on your computer, server/index.ts does. Each is
// loaded only when its guard lets it match.
export const routes: Routes = [
  { path: '', component: JoinComponent },
  { path: 'stage', canMatch: [roleGuard('presenter')], loadComponent: () => import('./stage-view').then((m) => m.StageViewComponent) },
  { path: 'watch', canMatch: [roleGuard('attendee')], loadComponent: () => import('./watch-view').then((m) => m.WatchViewComponent) },
  { path: 'report', canMatch: [roleGuard('presenter')], loadComponent: () => import('./report').then((m) => m.ReportComponent) },
  { path: '**', redirectTo: '' },
];

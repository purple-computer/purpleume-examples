import type { Routes } from '@angular/router';

import { clinicianGuard } from './clinician.guard';

// Every path is a real path: on Vercel, vercel.json sends it to index.html;
// on Render and on your computer, server/index.ts does. Each side is loaded
// only when it is opened.
export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'clinic' },
  { path: 'clinic/sign-in', loadComponent: () => import('./sign-in').then((m) => m.SignInComponent) },
  { path: 'clinic', canActivate: [clinicianGuard], loadComponent: () => import('./clinic').then((m) => m.ClinicComponent) },
  { path: 'clinic/visit/:id', canActivate: [clinicianGuard], loadComponent: () => import('./clinician-visit').then((m) => m.ClinicianVisitComponent) },
  { path: 'visit/:id', loadComponent: () => import('./patient').then((m) => m.PatientComponent) },
  { path: '**', redirectTo: 'clinic' },
];

import type { Routes } from '@angular/router';

import { HomeComponent } from './home';
import { LessonComponent } from './lesson';
import { lessonLinkGuard } from './lesson-link.guard';

// /lesson is a real path: on Vercel, vercel.json sends it to index.html; on
// Render and on your computer, server/index.ts does. The link itself is in the
// fragment, which the browser sends to no server.
export const routes: Routes = [
  { path: '', component: HomeComponent },
  { path: 'lesson', component: LessonComponent, canActivate: [lessonLinkGuard] },
  { path: '**', redirectTo: '' },
];

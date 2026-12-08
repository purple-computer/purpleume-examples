import type { Routes } from '@angular/router';

import { CallComponent } from './call';
import { JoinComponent } from './join';

// /call/:room is a real path: on Vercel, vercel.json sends it to index.html;
// on Render and on your computer, server/index.ts does.
export const routes: Routes = [
  { path: '', component: JoinComponent },
  { path: 'call/:room', component: CallComponent },
  { path: '**', redirectTo: '' },
];

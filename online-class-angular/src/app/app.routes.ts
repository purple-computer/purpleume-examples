import type { Routes } from '@angular/router';

import { HomeComponent } from './home';

// One page: the server's session cookie says whether the visitor is the
// teacher, a student or neither. /?code=K7MQ2D fills in the class code.
export const routes: Routes = [
  { path: '', component: HomeComponent },
  { path: '**', redirectTo: '' },
];

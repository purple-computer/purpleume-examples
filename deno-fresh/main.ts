// The Fresh app. Routes are files in routes/; the call is the only island.
import { App, staticFiles } from 'fresh';

import type { State } from './utils.ts';

export const app = new App<State>();

app.use(staticFiles());
app.fsRoutes();

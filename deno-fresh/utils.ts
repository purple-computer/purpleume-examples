import { createDefine } from 'fresh';

import type { Session } from './lib/session.ts';

/** What the middleware puts on ctx.state for the routes. */
export interface State {
  session: Session | null;
}

export const define = createDefine<State>();

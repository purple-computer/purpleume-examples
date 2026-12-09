// Every request: read the session cookie and put the session on ctx.state.
import { getCookies } from '@std/http/cookie';

import { readConfig } from '../lib/config.ts';
import { COOKIE, openSession } from '../lib/session.ts';
import { define } from '../utils.ts';

export default define.middleware((ctx) => {
  ctx.state.session = openSession(readConfig().apiSecret, getCookies(ctx.req.headers)[COOKIE]);
  return ctx.next();
});

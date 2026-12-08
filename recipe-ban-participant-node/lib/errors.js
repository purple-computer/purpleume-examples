// Turns a missing setting into a 500 that says what to set, and purpleUMe's
// refusals into answers with its error code.
import { ApiError, ConnectionError } from '@purpleume/server';

import { ConfigError, json } from './http.js';

export async function handle(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    if (err instanceof ApiError) return json({ error: err.code, requestId: err.requestId }, err.status >= 500 ? 502 : err.status);
    if (err instanceof ConnectionError) return json({ error: 'purpleUMe could not be reached' }, 502);
    throw err;
  }
}

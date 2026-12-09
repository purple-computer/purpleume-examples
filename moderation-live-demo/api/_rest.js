// The REST client of api/settings.js and api/incidents.js. Vercel does not turn
// files whose name starts with "_" into functions.
import { PurpleumeClient } from '@purpleume/server';

let client;
/** The REST client, made once; the tests replace it. */
export function rest() {
  return (client ??= new PurpleumeClient({ apiSecret: process.env.PURPLEUME_API_SECRET }));
}
export function setRest(c) {
  client = c;
}

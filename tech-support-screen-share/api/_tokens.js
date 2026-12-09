// The two kinds of token of a support session. Vercel does not turn files
// whose name starts with "_" into functions.
import { AccessToken } from '@purpleume/server';

import { isAgent } from './_lib.js';

// The customer sends a screen and their voice and hears the agent; they
// receive the pointer but send no messages. The agent talks, watches and
// points. Written out: a token without grants allows everything.
export const CUSTOMER_GRANTS = { publish: true, subscribe: true, sources: ['screen', 'microphone'], message: false };
export const AGENT_GRANTS = { publish: true, subscribe: true, sources: ['microphone'], message: true };

let tokens;
function signer() {
  // Signed locally with a key derived from the secret: no request to purpleUMe.
  return (tokens ??= new AccessToken({ apiSecret: process.env.PURPLEUME_API_SECRET }));
}

/** The token of one person in a support session's room. The role comes from the identity this server made. */
export function mintFor(room, identity, name) {
  return signer().mint({
    room,
    identity,
    name,
    ttl: 600, // seconds to join; people already in the session stay connected
    grants: isAgent(identity) ? AGENT_GRANTS : CUSTOMER_GRANTS,
  });
}

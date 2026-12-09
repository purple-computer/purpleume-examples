// The grants of each token, with no SvelteKit in it, so the tests can call
// it directly. src/routes/api/token/+server.ts is the endpoint around it.
import type { AccessToken } from '@purpleume/server';

import type { Session } from './store.ts';

// purpleume:excerpt start
/**
 * A connection token for the session's class. The room and the identity come
 * from the server; `allowed` (may this student speak?) comes from the store,
 * where only the teacher can change it.
 */
export function mintFor(tokens: AccessToken, session: Session, room: string, allowed: boolean): string {
  const base = {
    room,
    identity: session.identity,
    ttl: 600, // seconds to join; people already in the class stay connected
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  };
  if (session.role === 'teacher') {
    return tokens.mint({
      ...base,
      name: 'Teacher',
      metadata: JSON.stringify({ role: 'teacher' }),
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true },
    });
  }
  return tokens.mint({
    ...base,
    name: session.name,
    metadata: JSON.stringify({ role: 'student' }),
    grants: allowed
      ? { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true }
      : // Watches, listens and chats. Publishing anything is refused.
        { publish: false, subscribe: true, sources: [], message: true },
  });
}
// purpleume:excerpt end

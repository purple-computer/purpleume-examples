import type { AccessToken } from '@purpleume/server';

import type { User } from './users';

/** A connection token for one call: the room and the identity come from the server. */
export function mintCallToken(tokens: AccessToken, room: string, user: User): string {
  return tokens.mint({
    room,
    identity: user.id,
    name: user.name,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  });
}

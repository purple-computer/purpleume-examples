import type { AccessToken } from '@purpleume/server';

/** A connection token for one match: the room and the identity come from the server. */
export function mintCallToken(tokens: AccessToken, room: string, identity: string): string {
  return tokens.mint({
    room,
    identity,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true },
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  });
}

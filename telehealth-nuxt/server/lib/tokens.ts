// The connection token of one side of a visit. The room comes from the signed
// visit id and the identity from the signed cookie: never from the browser.
import type { AccessToken } from '@purpleume/server';

/** Seconds a token is valid for joining. People already in the visit stay; the SDK asks for a new one through getToken when it reconnects. */
export const TTL = 600;

export function mintVisitToken(tokens: AccessToken, room: string, identity: string, name: string): string {
  return tokens.mint({
    room,
    identity,
    name,
    ttl: TTL,
    // Written out: a token without grants allows everything. message: the
    // chat beside the video.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true },
  });
}

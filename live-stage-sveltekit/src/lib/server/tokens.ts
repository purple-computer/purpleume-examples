// The tokens of this application, with no SvelteKit in it, so the tests can
// decode what each one allows. The endpoints in src/routes/api hand them out.
import type { AccessToken } from '@purpleume/server';

import type { Viewer } from './store.ts';

/** The one room of this application, unless ROOM_NAME says otherwise. */
export const ROOM = 'live-stage';
/** The host's identity when they go live from the browser. */
export const HOST_IDENTITY = 'host';
/** The identity of a broadcast from OBS over WHIP. */
export const STUDIO_IDENTITY = 'studio';
/** How long OBS can connect with a WHIP token. */
export const WHIP_HOURS = 4;
/** The WHIP address OBS sends to. */
export const WHIP_SERVER = 'https://global.rtc.purpleume.com/whip';

// purpleume:excerpt start
/**
 * A viewer's token, decided by the server from what the store says: a
 * view-only token in the audience, a token that can publish on stage.
 */
export function viewerToken(tokens: AccessToken, v: Viewer, room = ROOM): string {
  const name = v.name || 'Guest';
  if (v.state === 'stage') {
    return tokens.mint({
      room,
      identity: v.stageIdentity, // a new identity for each turn on stage
      name,
      ttl: 600, // seconds to join; people already in the room stay connected
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
      // Moderate this guest's video, whatever the project's default is.
      moderation: true,
    });
  }
  return tokens.mint({
    room,
    identity: v.id,
    name,
    ttl: 600,
    // Watch only: no track of any source can be published.
    grants: { publish: false, subscribe: true, sources: [], message: false },
  });
}
// purpleume:excerpt end

/** The host's token for the browser: camera and microphone, moderated. */
export function hostToken(tokens: AccessToken, room = ROOM): string {
  return tokens.mint({
    room,
    identity: HOST_IDENTITY,
    name: 'Host',
    ttl: 600,
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    moderation: true,
  });
}

/**
 * The host's token for OBS over WHIP. It is the stream key: OBS uses the same
 * token each time it connects or reconnects, so it lasts the whole broadcast
 * plus a margin, not 10 minutes like the browser tokens.
 */
export function whipToken(tokens: AccessToken, room = ROOM): string {
  return tokens.mint({
    room,
    identity: STUDIO_IDENTITY, // one encoder at a time: a second one replaces the first
    name: 'Host',
    ttl: WHIP_HOURS * 3600,
    grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false },
    moderation: true,
  });
}

import type { AccessToken } from '@purpleume/server';

import type { Role } from './store.ts';

// purpleume:excerpt start
/**
 * A connection token for one audio room. The role comes from the server's
 * records, never from the page: a listener who edits the page still gets a
 * token that cannot publish.
 */
export function mintRoomToken(tokens: AccessToken, roomId: string, identity: string, name: string, role: Role): string {
  const onStage = role === 'host' || role === 'speaker';
  return tokens.mint({
    room: roomId,
    identity,
    name,
    // Every page reads the role from here to put people on stage or in the audience.
    metadata: JSON.stringify({ role }),
    ttl: 600, // seconds to join; people already in the room stay connected
    // Written out: a token without grants allows everything. Listeners
    // receive only; the host and speakers send their microphone. Everyone
    // can send messages (raised hands).
    grants: onStage
      ? { publish: true, subscribe: true, sources: ['microphone'], message: true }
      : { publish: false, subscribe: true, sources: [], message: true },
    // An audio-only room: no video, billed at the audio rate. Every token of
    // a room must carry the same value.
    maxResolution: 'audio',
  });
}
// purpleume:excerpt end

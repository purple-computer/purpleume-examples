// What this app asks of purpleUMe on the server: tokens, signed locally, and
// the REST API for who is in each channel and for moderation. Server-side only.
import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';

import { canSpeak, roomOf, visibleChannels, type Channel } from './channels';
import { apiSecret } from './secret';
import type { Member } from './session';

let tokens: AccessToken | undefined;
function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** What the routes use of the REST client; the tests pass a stand-in. */
export type Rest = Pick<PurpleumeClient, 'participants'>;
let client: Rest | undefined;
export function rest(): Rest {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
export function setRest(c: Rest): void {
  client = c;
}

// purpleume:excerpt start
// A voice channel's token: an audio-only room (maxResolution 'audio', billed
// at the audio rate), the microphone as the only source, and publish only for
// the roles that may speak in this channel. Listen-only members still hear
// everyone. The server picks the room and the identity, never the browser.
export function channelToken(member: Member, channel: Channel): string {
  return accessToken().mint({
    room: roomOf(channel),
    identity: member.identity,
    name: member.name,
    metadata: JSON.stringify({ role: member.role }),
    ttl: 600, // seconds to join; the SDK asks for a new one when it reconnects
    grants: {
      publish: canSpeak(member.role, channel),
      subscribe: true,
      sources: ['microphone'],
      message: false,
    },
    maxResolution: 'audio',
  });
}
// purpleume:excerpt end

export type Present = { identity: string; name: string; muted: boolean };

/** Who is in each channel the member can see, from the REST API. An empty channel has no room. */
export async function presence(member: Member): Promise<Record<string, Present[]>> {
  const out: Record<string, Present[]> = {};
  await Promise.all(
    visibleChannels(member.role).map(async (c) => {
      try {
        const page = await rest().participants.list(roomOf(c), { limit: 100 });
        out[c.id] = page.data.map((p) => ({
          identity: p.identity,
          name: p.name ?? p.identity,
          muted: !p.tracks.some((t) => t.source === 'microphone' && !t.muted),
        }));
      } catch (err) {
        if (err instanceof ApiError && err.code === 'not_found') out[c.id] = [];
        else throw err;
      }
    }),
  );
  return out;
}

export type Action = 'mute' | 'unmute' | 'remove' | 'ban';
export const ACTIONS: readonly Action[] = ['mute', 'unmute', 'remove', 'ban'];

/**
 * A moderator's action on a member in a channel. A mute from the server holds
 * for that identity and the microphone until the room closes, even if they
 * rejoin; only the server lifts it (unmute). A ban keeps the identity out of
 * the room until its current tokens expire.
 */
export async function moderate(channel: Channel, identity: string, action: Action): Promise<void> {
  const room = roomOf(channel);
  const participants = rest().participants;
  if (action === 'mute' || action === 'unmute') await participants.mute(room, identity, { muted: action === 'mute', sources: ['microphone'] });
  else await participants.remove(room, identity, { ban: action === 'ban' });
}

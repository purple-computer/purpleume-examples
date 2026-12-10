// What this app asks of purpleUMe on the server: tokens, signed locally, and
// the REST API for the live talks and the host's actions. Server-side only.
import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';

import { apiSecret } from './secret.js';
import { HOST, split, topicOf, type Role } from './stage.js';
import { idOfRoom } from './talks.js';

let signer: { secret: string; token: AccessToken } | undefined;
function accessToken(): AccessToken {
  const secret = apiSecret();
  if (signer?.secret !== secret) signer = { secret, token: new AccessToken({ apiSecret: secret }) };
  return signer.token;
}

/** What the server uses of the REST client; the tests pass a stand-in. */
export type Rest = Pick<PurpleumeClient, 'rooms' | 'participants'>;
let client: Rest | undefined;
export function rest(): Rest {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
export function setRest(c: Rest): void {
  client = c;
}

/**
 * One audio-only room per talk ('audio' is billed at the audio rate), and a
 * token by role. Listeners only receive. Speakers and the host may also send
 * their microphone. The role and the topic travel in the metadata, so every
 * app can draw the stage. Everyone may send room messages: a listener raises
 * a hand with one, addressed to the host.
 */
export function talkToken(room: string, role: Role, person: { identity: string; name: string }, topic = ''): string {
  return accessToken().mint({
    room,
    identity: person.identity,
    name: person.name,
    metadata: JSON.stringify(role === 'host' ? { role, topic } : { role }),
    ttl: 600, // seconds to join; the SDK asks for a new one when it reconnects
    grants:
      role === 'listener'
        ? { publish: false, subscribe: true, message: true }
        : { publish: true, subscribe: true, sources: ['microphone'], message: true },
    maxResolution: 'audio',
  });
}

/** The topic of the messages from this server about the stage. */
export const STAGE_TOPIC = 'stage';

/**
 * Tells one participant about the stage: `{ invite }` (join again as a
 * speaker with this invitation) or `{ audience: true }` (join again as a
 * listener). The message has no sender, so the app knows it came from this
 * server and not from another participant.
 */
export async function sendStage(room: string, identity: string, payload: { invite: string } | { audience: true }): Promise<void> {
  await rest().rooms.sendMessage(room, { topic: STAGE_TOPIC, payload: JSON.stringify(payload), to: [identity] });
}

export type LiveTalk = { id: string; topic: string; speakers: string[]; listeners: number };

/** The talks with someone in them now: active rooms of this app, with the host's topic. */
export async function liveTalks(): Promise<LiveTalk[]> {
  const out: LiveTalk[] = [];
  for await (const room of rest().rooms.listAll()) {
    const id = idOfRoom(room.name);
    if (!id) continue;
    const people = (await rest().participants.list(room.name, { limit: 500 }).catch(() => ({ data: [] }))).data;
    const { stage, audience } = split(people);
    out.push({
      id,
      topic: topicOf(people.find((p) => p.identity === HOST)?.metadata) || 'Untitled talk',
      speakers: stage.map((p) => p.name ?? p.identity),
      listeners: audience.length,
    });
  }
  return out;
}

/**
 * The microphone is held by the server: a mute from the server lasts for that
 * identity until the room closes, and only the server lifts it. A speaker
 * sent back to the audience cannot keep talking, and an invitation lifts it.
 */
export async function setMicrophoneMuted(room: string, identity: string, muted: boolean): Promise<void> {
  await rest()
    .participants.mute(room, identity, { muted, sources: ['microphone'] })
    .catch((err) => {
      // Lifting a mute of someone who is not in the room: nothing to lift.
      if (!(muted === false && err instanceof ApiError && err.code === 'not_found')) throw err;
    });
}

export async function removeParticipant(room: string, identity: string, ban: boolean): Promise<void> {
  await rest().participants.remove(room, identity, { ban });
}

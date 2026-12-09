// What this app asks of purpleUMe on the server: tokens, signed locally, and
// the REST API for the list of live talks, the recap and the host's actions.
// Server-side only.
import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';

import { apiSecret } from './secret';
import { HOST, type Listener } from './session';
import { split, TOPIC, topicOf, type Role } from './stage';
import { idOfRoom, invite, ROOM_PREFIX } from './talks';

let tokens: AccessToken | undefined;
function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** What the server uses of the REST client; the tests pass a stand-in. */
export type Rest = Pick<PurpleumeClient, 'rooms' | 'participants' | 'events'>;
let client: Rest | undefined;
export function rest(): Rest {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
export function setRest(c: Rest): void {
  client = c;
}

// purpleume:excerpt start
// One audio-only room per talk ('audio' is billed at the audio rate), and a
// token by role. Listeners subscribe only and may send messages (raised
// hands). Speakers and the host may also publish their microphone. The role
// and the topic travel in the metadata, so every page can draw the stage.
const GRANTS: Record<Role, { publish: boolean; subscribe: boolean; sources?: ['microphone']; message: boolean }> = {
  host: { publish: true, subscribe: true, sources: ['microphone'], message: true },
  speaker: { publish: true, subscribe: true, sources: ['microphone'], message: true },
  listener: { publish: false, subscribe: true, message: true },
};

export function talkToken(room: string, role: Role, who: Listener | null, topic = ''): string {
  const person = role === 'host' ? { identity: HOST, name: 'Host' } : who!;
  return accessToken().mint({
    room,
    identity: person.identity,
    name: person.name,
    metadata: JSON.stringify(role === 'host' ? { role, topic } : { role }),
    ttl: 600, // seconds to join; the SDK asks for a new one when it reconnects
    grants: { ...GRANTS[role], ...(GRANTS[role].sources ? { sources: [...GRANTS[role].sources!] } : {}) },
    maxResolution: 'audio',
  });
}
// purpleume:excerpt end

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

export type PastTalk = { room: string; topic: string; endedAt: number; minutes: number; peak: number | undefined };

/**
 * Talks that ended in the last few days, from the events purpleUMe keeps for
 * 30 days (GET /v1/events): room.finished for the length and the peak, and
 * the host's participant.joined for the topic.
 */
export async function recap(days = 3, now = Date.now()): Promise<PastTalk[]> {
  const since = new Date(now - days * 86400_000);
  const topics = new Map<string, string>();
  let seen = 0;
  for await (const e of rest().events.listAll({ type: 'participant.joined', since })) {
    if (e.type === 'participant.joined' && e.data.room.name.startsWith(ROOM_PREFIX) && e.data.participant.identity === HOST) {
      topics.set(e.data.room.sid, topicOf(e.data.participant.metadata));
    }
    if (++seen >= 5000) break;
  }
  const out: PastTalk[] = [];
  seen = 0;
  for await (const e of rest().events.listAll({ type: 'room.finished', since })) {
    if (e.type === 'room.finished' && idOfRoom(e.data.room.name)) {
      out.push({
        room: e.data.room.name,
        topic: topics.get(e.data.room.sid) || 'Untitled talk',
        endedAt: e.created * 1000,
        minutes: Math.round((e.data.usage?.durationSeconds ?? 0) / 60),
        peak: e.data.usage?.peakParticipants,
      });
    }
    if (++seen >= 5000) break;
  }
  return out.reverse(); // newest first
}

/**
 * The host's actions. Stage changes go to one listener as a message, and the
 * microphone is held by the server: a mute from the server lasts for that
 * identity until the room closes, and only the server lifts it, so a speaker
 * sent back to the audience cannot keep talking, and an invitation lifts it.
 */
export async function inviteToStage(room: string, identity: string): Promise<void> {
  await rest()
    .participants.mute(room, identity, { muted: false, sources: ['microphone'] })
    .catch((err) => {
      if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
    });
  await rest().rooms.sendMessage(room, { topic: TOPIC.stage, payload: JSON.stringify({ type: 'invite', invite: invite(room, identity) }), to: [identity] });
}

export async function moveToAudience(room: string, identity: string): Promise<void> {
  await rest().participants.mute(room, identity, { muted: true, sources: ['microphone'] });
  await rest().rooms.sendMessage(room, { topic: TOPIC.stage, payload: JSON.stringify({ type: 'audience' }), to: [identity] });
}

export async function setSpeakerMuted(room: string, identity: string, muted: boolean): Promise<void> {
  await rest().participants.mute(room, identity, { muted, sources: ['microphone'] });
}

export async function removeListener(room: string, identity: string, ban: boolean): Promise<void> {
  await rest().participants.remove(room, identity, { ban });
}

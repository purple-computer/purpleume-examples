// Who is on the stage and the messages of the stage, the same rules as the
// web page of the audio-rooms-nextjs example. Kept apart from React so that
// they can be tested.
import type { Role } from './api';

/** The role a participant joined with, from the metadata of their token. */
export function roleOf(metadata: string | undefined): Role {
  try {
    const role = (JSON.parse(metadata ?? '{}') as { role?: string }).role;
    return role === 'host' || role === 'speaker' ? role : 'listener';
  } catch {
    return 'listener';
  }
}

/** The topic of the talk, carried in the host's metadata. */
export function topicOf(metadata: string | undefined): string {
  try {
    const topic = (JSON.parse(metadata ?? '{}') as { topic?: unknown }).topic;
    return typeof topic === 'string' ? topic : '';
  } catch {
    return '';
  }
}

/** Message topics: listeners raise hands to the host; the server sends stage changes to one listener. */
export const TOPIC = { hand: 'hand', stage: 'stage' } as const;
/** The host's identity in every talk, set by the server. */
export const HOST = 'host';

export type StageMessage = { type: 'invite'; invite: string } | { type: 'audience' };

export function parseStageMessage(payload: string): StageMessage | null {
  try {
    const m = JSON.parse(payload) as Partial<{ type: string; invite: string }>;
    if (m.type === 'invite' && typeof m.invite === 'string') return { type: 'invite', invite: m.invite };
    if (m.type === 'audience') return { type: 'audience' };
    return null;
  } catch {
    return null;
  }
}

/** The stage and the audience of a room, from its participants. */
export function split<P extends { metadata?: string | undefined }>(people: readonly P[]): { stage: P[]; audience: P[] } {
  const stage = people.filter((p) => roleOf(p.metadata) !== 'listener');
  return { stage, audience: people.filter((p) => !stage.includes(p)) };
}

/**
 * Sends a message, trying again for a few seconds while the message channel
 * is still opening: right after joining, the first send can be refused with
 * not_connected.
 */
export async function sendWithRetry<T>(send: () => Promise<T>, tries = 6, waitMs = 500): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await send();
    } catch (err) {
      if (i >= tries || (err as { code?: string }).code !== 'not_connected') throw err;
      await new Promise<void>((r) => setTimeout(() => r(), waitMs));
    }
  }
}

/**
 * The talk id in what the listener pasted: the id, the host's link
 * (`https://.../talk/<id>?topic=...`) or the app's link (`audiorooms://talk/<id>`).
 */
export function talkIdFrom(input: string): string | null {
  const m = input.trim().match(/(?:^|\/talk\/)([a-z0-9]{10}-[\w-]{12})(?:[/?#]|$)/);
  return m ? m[1] : null;
}

/** Why the talk ended for this listener, in words. */
export function endedText(reason: string): string {
  if (reason === 'kicked') return 'The host removed you from this talk.';
  if (reason === 'client_initiated') return 'You left the talk.';
  if (reason === 'room_closed') return 'The talk has ended.';
  return `The talk ended for you: ${reason}.`;
}

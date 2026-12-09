// Plain functions shared by the pages, the server and the tests: who is on
// the stage, and the messages of the stage.

export type Role = 'host' | 'speaker' | 'listener';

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
 * Raised hands: the latest message of each listener in the audience, from
 * their current connection only. A listener who comes back (from the stage,
 * or after a reload) has a new sid, so an old hand does not count: the host
 * invites only someone whose messages are open again.
 */
export function raisedHands(events: readonly { identity: string; sid: string; payload: string }[], audience: ReadonlyMap<string, string>): string[] {
  const state = new Map<string, boolean>();
  for (const e of events) if (audience.get(e.identity) === e.sid) state.set(e.identity, e.payload === 'up');
  return [...state].filter(([, up]) => up).map(([id]) => id);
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
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

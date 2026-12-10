// Who is on the stage: the role a participant joined with travels in the
// metadata of their token, and the host's metadata carries the topic.

export type Role = 'host' | 'speaker' | 'listener';

/** The host's identity in every talk. */
export const HOST = 'host';

/** The role a participant joined with, from the metadata of their token. */
export function roleOf(metadata: string | null | undefined): Role {
  try {
    const role = (JSON.parse(metadata ?? '{}') as { role?: string }).role;
    return role === 'host' || role === 'speaker' ? role : 'listener';
  } catch {
    return 'listener';
  }
}

/** The topic of the talk, carried in the host's metadata. */
export function topicOf(metadata: string | null | undefined): string {
  try {
    const topic = (JSON.parse(metadata ?? '{}') as { topic?: unknown }).topic;
    return typeof topic === 'string' ? topic : '';
  } catch {
    return '';
  }
}

/** The stage and the audience of a room, from its participants. */
export function split<P extends { metadata?: string | null }>(people: readonly P[]): { stage: P[]; audience: P[] } {
  const stage = people.filter((p) => roleOf(p.metadata) !== 'listener');
  return { stage, audience: people.filter((p) => !stage.includes(p)) };
}

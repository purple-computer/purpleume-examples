// The Q&A as data, with no Angular and no SDK in it, so that test/qa.test.ts
// can check it directly. Everything parsed here arrived over the room from
// another browser or from the server, so it is checked before use.

export type Role = 'presenter' | 'attendee';

/** The role is the first part of the identity the server put in the token. */
export const isPresenter = (identity: string) => identity.startsWith('presenter-');

export const MAX_QUESTION = 300;

/** A question an attendee sends to the presenters (topic "question"). */
export interface Question {
  readonly id: string;
  readonly text: string;
}

/** A question waiting for a presenter's approval. */
export interface Incoming {
  /** `<asker identity>:<question id>` */
  readonly key: string;
  readonly text: string;
  readonly asker: string;
}

/** A question a presenter approved, as the server keeps and sends it (topic "stage"). */
export interface StageQuestion extends Incoming {
  readonly votes: number;
  readonly at: number;
}

function parse(payload: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(payload);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** An attendee's question, keyed by the sender the server reports (not by anything in the payload). */
export function parseQuestion(payload: string, fromIdentity: string, asker: string): Incoming | null {
  const q = parse(payload);
  const id = q?.['id'];
  const text = q?.['text'];
  if (typeof id !== 'string' || !/^[\w-]{1,40}$/.test(id) || typeof text !== 'string' || !text.trim()) return null;
  if (!fromIdentity.startsWith('attendee-')) return null;
  return { key: `${fromIdentity}:${id}`, text: text.trim().slice(0, MAX_QUESTION), asker };
}

export function parseStage(payload: string): StageQuestion | null {
  const q = parse(payload);
  if (!q || typeof q['key'] !== 'string' || typeof q['text'] !== 'string') return null;
  return { key: q['key'], text: q['text'], asker: typeof q['asker'] === 'string' ? q['asker'] : '', votes: Number(q['votes']) || 0, at: Number(q['at']) || 0 };
}

export function parseVotes(payload: string): { key: string; votes: number } | null {
  const v = parse(payload);
  return v && typeof v['key'] === 'string' && Number.isInteger(v['votes']) ? { key: v['key'], votes: v['votes'] as number } : null;
}

/** Adds a question to a list once. */
export function addOnce<T extends { key: string }>(list: readonly T[], item: T): readonly T[] {
  return list.some((x) => x.key === item.key) ? list : [...list, item];
}

/** A vote count arrived: counts only grow, so a late, smaller one is ignored. */
export function applyVotes(list: readonly StageQuestion[], v: { key: string; votes: number }): readonly StageQuestion[] {
  return list.map((q) => (q.key === v.key ? { ...q, votes: Math.max(q.votes, v.votes) } : q));
}

/** Most votes first, then the newest. */
export function byVotes(list: readonly StageQuestion[]): StageQuestion[] {
  return [...list].sort((a, b) => b.votes - a.votes || b.at - a.at);
}

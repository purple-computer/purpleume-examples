// What the routes and the join action decide, with no SvelteKit in it, so the
// tests can call it directly. Each function answers a status and a body.
import { randomUUID, timingSafeEqual } from 'node:crypto';

import type { AccessToken, PurpleumeClient } from '@purpleume/server';

import { identityOf, MAX_QUESTION, type Role, type StageQuestion } from '../roles.ts';
import type { Kv } from './kv.ts';
import type { Session } from './session.ts';

export type Answer = { status: number; body: Record<string, unknown> };
/** What the routes use of the REST client; the tests pass a stand-in. */
export type Rest = Pick<PurpleumeClient, 'rooms'>;

/** Seconds a token is valid for joining. The SDK asks again through getToken when it reconnects later. */
export const TTL = 600;
/** Wrong passcodes allowed per address in ten minutes. */
const TRIES = 10;
const STAGE_MAX = 50;
const WEEK = 7 * 24 * 3600;

/** True when `given` is the presenter passcode; nobody presents while it is under 12 characters. */
export function presenterPasscodeOk(want: string, given: string): boolean {
  if (want.length < 12) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The join form action ({"name", "passcode"?}): with the presenter passcode
 * the visitor presents; without one they attend. The session goes into a
 * signed cookie (the action sets it).
 */
export async function join(store: Kv, want: string, ip: string, body: unknown): Promise<Answer & { session?: Session }> {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 40) : '';
  if (!name) return { status: 400, body: { error: 'enter your name' } };
  const passcode = typeof b.passcode === 'string' ? b.passcode : '';
  if (passcode && !presenterPasscodeOk(want, passcode)) {
    const window = Math.floor(Date.now() / 600_000);
    if ((await store.incr(`tries:${ip || 'unknown'}:${window}`, 600)) > TRIES) return { status: 429, body: { error: 'too many tries, wait ten minutes' } };
    return { status: 403, body: { error: 'wrong presenter passcode' } };
  }
  const role: Role = passcode ? 'presenter' : 'attendee';
  const session: Session = { id: randomUUID().slice(0, 13), name, role };
  return { status: 200, body: { role, name }, session };
}

/** POST /api/token: a token for the webinar room, by the role in the session. */
export function tokenFor(tokens: AccessToken, room: string, session: Session): Answer {
  // purpleume:excerpt start
  const presenter = session.role === 'presenter';
  const identity = identityOf(session.role, session.id);
  const token = tokens.mint({
    room,
    // The role is part of the identity, so pages know whom to ask.
    identity,
    name: session.name,
    ttl: TTL,
    // Written out: a token without grants allows everything.
    grants: presenter
      ? // Presenters: camera, microphone and slides (screen), and messages.
        { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true }
      : // Attendees watch and listen. The message grant lets them send
        // questions; they receive messages without it.
        { publish: false, subscribe: true, sources: [], message: true },
  });
  // purpleume:excerpt end
  return { status: 200, body: { token, role: session.role, identity } };
}

/** The questions on stage, newest first, with their vote counts. */
export async function stage(store: Kv, room: string): Promise<StageQuestion[]> {
  const list = await store.list<StageQuestion>(`stage:${room}`);
  return Promise.all(list.map(async (q) => ({ ...q, votes: Number((await store.get<number>(`votes:${q.key}`)) ?? 0) })));
}

/** True for the REST API's not_found: the room is not open. */
function notFound(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'not_found';
}

/**
 * POST /api/stage {"key", "text", "asker"}: a presenter approves a question.
 * The server keeps it and sends it to everyone in the room on the topic
 * "stage". Messages from the server carry no `from`, which is how pages tell
 * them from a message an attendee could have sent.
 */
export async function approve(store: Kv, rest: Rest, room: string, session: Session, body: unknown): Promise<Answer> {
  if (session.role !== 'presenter') return { status: 403, body: { error: 'only presenters approve questions' } };
  const b = (body ?? {}) as Record<string, unknown>;
  const key = typeof b.key === 'string' && /^attendee-[\w-]{1,20}:[\w-]{1,40}$/.test(b.key) ? b.key : null;
  const text = typeof b.text === 'string' ? b.text.trim().slice(0, MAX_QUESTION) : '';
  const asker = typeof b.asker === 'string' ? b.asker.trim().slice(0, 40) : '';
  if (!key || !text) return { status: 400, body: { error: 'send {"key", "text", "asker"}' } };

  const q: StageQuestion = { key, text, asker, votes: 0, at: Date.now() };
  // Once per question, even when two presenters approve it at the same moment.
  if (!(await store.add(`staged:${key}`, 1, WEEK))) return { status: 200, body: { question: q, sent: false } };
  await store.push(`stage:${room}`, q, STAGE_MAX);
  try {
    await rest.rooms.sendMessage(room, { topic: 'stage', payload: JSON.stringify(q) });
  } catch (err) {
    // not_found: the room is not open. The question is kept for GET.
    if (!notFound(err)) throw err;
  }
  return { status: 200, body: { question: q, sent: true } };
}

/** POST /api/vote {"key"}: one upvote per identity; the new count goes to everyone on the topic "votes". */
export async function vote(store: Kv, rest: Rest, room: string, session: Session, body: unknown): Promise<Answer> {
  const key = typeof (body as { key?: unknown } | null)?.key === 'string' ? (body as { key: string }).key : '';
  if (!(await stage(store, room)).some((q) => q.key === key)) return { status: 404, body: { error: 'no such question on stage' } };
  if (!(await store.add(`voted:${key}:${identityOf(session.role, session.id)}`, 1, WEEK))) return { status: 409, body: { error: 'you voted for this question already' } };
  const votes = await store.incr(`votes:${key}`);
  try {
    await rest.rooms.sendMessage(room, { topic: 'votes', payload: JSON.stringify({ key, votes }) });
  } catch (err) {
    if (!notFound(err)) throw err;
  }
  return { status: 200, body: { key, votes } };
}

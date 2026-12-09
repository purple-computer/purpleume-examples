// The session: one room for the guest and the viewers, and the questions in
// your store. Viewers never send questions to the room: they go to the server,
// and only what the moderator approves reaches the screens.
import { randomUUID } from 'node:crypto';

import { cookie } from './http';
import type { Kv } from './kv';
import { accessToken, notFound, rest } from './purpleume';

/** The session's room. Set AMA_ROOM to run several sessions from one project. */
export const amaRoom = () => process.env.AMA_ROOM || 'ama-live';
export const GUEST_IDENTITY = 'guest';
/** Topics of the server's messages: the question on screen, and "the list changed". */
export const QUESTION_TOPIC = 'question';
export const LIST_TOPIC = 'questions';
export const QUESTIONS_MAX = 500;
/** How many questions a viewer can have waiting for review at once. */
export const PENDING_MAX = 3;

export type QuestionState = 'pending' | 'approved' | 'rejected' | 'answered';

export interface Question {
  id: string;
  text: string;
  /** The viewer's id: kept on the server, never shown. */
  author: string;
  name: string;
  state: QuestionState;
  askedAt: number;
  answeredAt?: number;
}

/** What viewers see of a question. */
export type PublicQuestion = { id: string; text: string; name: string; votes: number; state: QuestionState };

// Viewers are anonymous here: a random id in a cookie, one vote per question per id.
export const VIEWER_COOKIE = 'ama-live-viewer';

export function viewerId(request: Request): string | null {
  const id = cookie(request, VIEWER_COOKIE);
  return id && /^v-[0-9a-f-]{36}$/.test(id) ? id : null;
}

export function newViewerCookie(): { id: string; header: string } {
  const id = `v-${randomUUID()}`;
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return { id, header: `${VIEWER_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 24 * 3600}${secure}` };
}

export const questionOf = (store: Kv, id: string) => store.get<Question>(`question:${id}`);

export async function allQuestions(store: Kv): Promise<(Question & { votes: number })[]> {
  const ids = await store.list('questions');
  const qs = await Promise.all(ids.map(async (id) => ({ q: await questionOf(store, id), votes: (await store.get<number>(`votes:${id}`)) ?? 0 })));
  return qs.filter((x) => x.q !== null).map((x) => ({ ...x.q!, votes: x.votes }));
}

export const toPublic = (q: Question & { votes: number }): PublicQuestion => ({ id: q.id, text: q.text, name: q.name, votes: q.votes, state: q.state });

/** The approved questions by votes, and the one on screen: what a viewer loads when the page opens. */
export async function board(store: Kv): Promise<{ approved: PublicQuestion[]; current: PublicQuestion | null }> {
  const all = await allQuestions(store);
  const currentId = await store.get<string>('current');
  const current = all.find((q) => q.id === currentId);
  const approved = all.filter((q) => q.state === 'approved').sort((a, b) => b.votes - a.votes || a.askedAt - b.askedAt);
  return { approved: approved.map(toPublic), current: current ? toPublic(current) : null };
}

/** A watch-only token for a viewer. Messages from the server arrive without the message grant. */
export function viewerToken(id: string): string {
  return accessToken().mint({
    room: amaRoom(),
    identity: id,
    ttl: 300, // seconds to join; reconnects ask again
    grants: { publish: false, subscribe: true, sources: [], message: false },
  });
}

/** Sends a server message to everyone in the room. An empty room is fine: late joiners load the board. */
export async function broadcast(topic: string, payload: unknown): Promise<void> {
  try {
    await rest().rooms.sendMessage(amaRoom(), { topic, payload: JSON.stringify(payload) });
  } catch (err) {
    if (!notFound(err)) throw err;
  }
}

/** Approves or rejects a pending question. Approving tells the viewers' pages to reload the list. */
export async function review(store: Kv, id: string, approve: boolean): Promise<boolean> {
  const q = await questionOf(store, id);
  if (!q || q.state !== 'pending') return false;
  await store.set(`question:${id}`, { ...q, state: approve ? 'approved' : 'rejected' });
  if (approve) await broadcast(LIST_TOPIC, { changed: true });
  return true;
}

// purpleume:excerpt start
/**
 * Puts an approved question on every screen, or clears the screen with null.
 * The store first, so a viewer who joins later loads the same card; then one
 * message from the server, so every page shows it at the same moment.
 */
export async function putOnScreen(store: Kv, id: string | null): Promise<PublicQuestion | null | false> {
  const q = id === null ? null : await questionOf(store, id);
  if (id !== null && (!q || (q.state !== 'approved' && q.state !== 'answered'))) return false;

  // The question that was on screen counts as answered.
  const previous = await store.get<string>('current');
  const old = previous ? await questionOf(store, previous) : null;
  if (old && old.state === 'approved') await store.set(`question:${old.id}`, { ...old, state: 'answered', answeredAt: Date.now() });
  await store.set('current', q?.id ?? '');

  const card = q ? toPublic({ ...q, votes: (await store.get<number>(`votes:${q.id}`)) ?? 0 }) : null;
  try {
    // Sent by the server: the pages accept question cards only without `from`.
    await rest().rooms.sendMessage(amaRoom(), { topic: QUESTION_TOPIC, payload: JSON.stringify({ question: card }) });
  } catch (err) {
    if (!notFound(err)) throw err; // nobody in the room yet
  }
  await broadcast(LIST_TOPIC, { changed: true });
  return card;
}
// purpleume:excerpt end

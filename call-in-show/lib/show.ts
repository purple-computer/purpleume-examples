// The show: one room for the host, the caller on air and the audience, and a
// queue of callers in your store. purpleUMe knows only the room and who is in
// it; who waits, who is on air and who was dropped is your data.
import { randomUUID } from 'node:crypto';

import { cookie } from './http';
import type { Kv } from './kv';
import { accessToken, notFound, rest } from './purpleume';

/** The show's room. Set SHOW_ROOM to run several shows from one project. */
export const showRoom = () => process.env.SHOW_ROOM || 'call-in-show';
export const HOST_IDENTITY = 'host';
/** The topic of the server's cue to a caller: they are on air now. */
export const CUE_TOPIC = 'cue';
/** How many callers can wait at once. */
export const QUEUE_MAX = 50;

export type CallerState = 'waiting' | 'onair' | 'done';

export interface Caller {
  /** The viewer's id from their cookie: their identity while they watch. */
  id: string;
  name: string;
  topic: string;
  state: CallerState;
  /** Their identity while on air: a new one for each turn, so an old token cannot bring them back. */
  airIdentity: string;
  queuedAt: number;
  /** True while the host has cut their microphone. */
  micCut?: boolean;
}

// Viewers are anonymous here: a random id in a cookie is all the server knows.
export const VIEWER_COOKIE = 'call-in-show-viewer';

export function viewerId(request: Request): string | null {
  const id = cookie(request, VIEWER_COOKIE);
  return id && /^v-[0-9a-f-]{36}$/.test(id) ? id : null;
}

export function newViewerCookie(): { id: string; header: string } {
  const id = `v-${randomUUID()}`;
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return { id, header: `${VIEWER_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 24 * 3600}${secure}` };
}

export const callerOf = (store: Kv, id: string) => store.get<Caller>(`caller:${id}`);

/** The callers waiting, in order, and the caller on air (or null). */
export async function lineup(store: Kv): Promise<{ waiting: Caller[]; onAir: Caller | null }> {
  const ids = await store.list('queue');
  const callers = (await Promise.all(ids.map((id) => callerOf(store, id)))).filter((c): c is Caller => c !== null);
  return { waiting: callers.filter((c) => c.state === 'waiting'), onAir: callers.find((c) => c.state === 'onair') ?? null };
}

/** The token for a viewer's page: watch only, or camera and microphone while they are on air. */
export function viewerToken(id: string, caller: Caller | null): { token: string; onAir: boolean } {
  if (caller?.state === 'onair') {
    const token = accessToken().mint({
      room: showRoom(),
      identity: caller.airIdentity,
      name: `${caller.name}, on ${caller.topic}`,
      ttl: 300, // seconds to join; people already in the room stay connected
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return { token, onAir: true };
  }
  const token = accessToken().mint({
    room: showRoom(),
    identity: id,
    ttl: 300,
    // Written out: a token without grants allows everything. The cue still
    // arrives: receiving server messages needs no grant.
    grants: { publish: false, subscribe: true, sources: [], message: false },
  });
  return { token, onAir: false };
}

// purpleume:excerpt start
/** Puts a waiting caller on air: your store first, then the cue to their page. */
export async function putOnAir(store: Kv, id: string): Promise<'ok' | 'not_waiting' | 'busy'> {
  const caller = await callerOf(store, id);
  if (!caller || caller.state !== 'waiting') return 'not_waiting';
  if ((await lineup(store)).onAir) return 'busy'; // one caller on air at a time
  // The next token the page asks for can publish: a new identity for this turn.
  await store.set(`caller:${id}`, { ...caller, state: 'onair', airIdentity: `${id}.air-${randomUUID().slice(0, 8)}` });
  try {
    // The page watches with the viewer's identity; the cue tells it to rejoin now.
    await rest().rooms.sendMessage(showRoom(), { topic: CUE_TOPIC, payload: JSON.stringify({ onAir: true }), to: [id] });
  } catch (err) {
    if (!notFound(err)) throw err; // not watching right now: the page sees it on its next poll
  }
  return 'ok';
}

/** Takes the caller off air. With ban, the on-air identity cannot rejoin with a token the page still holds. */
export async function drop(store: Kv, id: string): Promise<boolean> {
  const caller = await callerOf(store, id);
  if (!caller || caller.state === 'done') return false;
  await store.set(`caller:${id}`, { ...caller, state: 'done' });
  await store.remove('queue', id);
  if (caller.state !== 'onair') return true;
  try {
    await rest().participants.remove(showRoom(), caller.airIdentity, { ban: true });
  } catch (err) {
    if (!notFound(err)) throw err; // they had already left
  }
  return true;
}
// purpleume:excerpt end

/**
 * The dump button: mutes the caller's microphone from the server. It stays
 * muted for this identity until the room closes or the server unmutes it; the
 * caller cannot unmute it from their page.
 */
export async function setMic(store: Kv, id: string, muted: boolean): Promise<boolean> {
  const caller = await callerOf(store, id);
  if (caller?.state !== 'onair') return false;
  await rest().participants.mute(showRoom(), caller.airIdentity, { muted, sources: ['microphone'] });
  await store.set(`caller:${id}`, { ...caller, micCut: muted });
  return true;
}

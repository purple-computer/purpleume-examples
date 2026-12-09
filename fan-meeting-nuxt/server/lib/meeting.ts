// The meet-and-greet: the talent stays in one room for the whole event, and
// fans with a ticket are let in one at a time. The queue and the clock are
// your server's; purpleUMe is told only who may join, and when a turn ends.
// No h3 here: the routes pass in what it needs, and the tests a stand-in.
import { randomBytes, randomUUID } from 'node:crypto';
import type { AccessToken, PurpleumeClient } from '@purpleume/server';

import type { Kv } from './kv';

/** What the event needs of the REST API: who is in the room, messages, removal. */
export type Rest = Pick<PurpleumeClient, 'participants' | 'rooms'>;

/** Everything the functions below work with. */
export interface Booth {
  store: Kv;
  rest: Rest;
  tokens: AccessToken;
  /** The event's room (MEET_ROOM). */
  room: string;
}

export const TALENT_IDENTITY = 'talent';
/** Topic of the server's message when a turn starts: its end time. */
export const TURN_TOPIC = 'turn';
/** How long a called fan has to join before the next fan is called. */
export const JOIN_WINDOW_MS = 45_000;
/** How often, at most, the server asks purpleUMe whether the called fan has joined. */
const CHECK_EVERY_MS = 2_000;

export type TicketStatus = 'unused' | 'queued' | 'called' | 'live' | 'used';

export interface Ticket {
  /** Public: in the fan's identity. */
  id: string;
  /** Secret: what the fan types or opens as a link. */
  code: string;
  turnSeconds: number;
  status: TicketStatus;
  name: string;
  queuedAt: number;
  calledAt: number;
  endsAt: number;
}

export const fanIdentity = (t: Ticket) => `fan-${t.id}`;
export const ticketById = (store: Kv, id: string) => store.get<Ticket>(`ticket:${id}`);
const save = (store: Kv, t: Ticket) => store.set(`ticket:${t.id}`, t);

export async function ticketByCode(store: Kv, code: unknown): Promise<Ticket | null> {
  if (typeof code !== 'string' || !/^[0-9a-f-]{36}$/.test(code)) return null;
  const id = await store.get<string>(`code:${code}`);
  return id ? ticketById(store, id) : null;
}

export async function issueTickets(store: Kv, count: number, turnSeconds: number): Promise<Ticket[]> {
  const tickets: Ticket[] = [];
  for (let i = 0; i < count; i++) {
    // A random UUID as the code: 122 random bits, so a code cannot be guessed.
    const t: Ticket = { id: randomBytes(4).toString('hex'), code: randomUUID(), turnSeconds, status: 'unused', name: '', queuedAt: 0, calledAt: 0, endsAt: 0 };
    await save(store, t);
    await store.set(`code:${t.code}`, t.id);
    await store.append('tickets', t.id);
    tickets.push(t);
  }
  return tickets;
}

/** Puts an unused ticket in the queue with the fan's name. A queued ticket opened again keeps its place. */
export async function redeem(store: Kv, t: Ticket, name: string, now = Date.now()): Promise<void> {
  if (t.status !== 'unused') return;
  await save(store, { ...t, status: 'queued', name, queuedAt: now });
  await store.append('queue', t.id);
}

export async function queued(store: Kv): Promise<Ticket[]> {
  const ids = await store.list('queue');
  return (await Promise.all(ids.map((id) => ticketById(store, id)))).filter((t): t is Ticket => t?.status === 'queued');
}

export async function current(store: Kv): Promise<Ticket | null> {
  const id = await store.get<string>('turn');
  return id ? ticketById(store, id) : null;
}

export const isPaused = async (store: Kv) => (await store.get<boolean>('paused')) === true;
export const setPaused = (store: Kv, paused: boolean) => store.set('paused', paused);

/** The fan's token, only while it is their turn: a short ttl, the ticket's identity, video moderated. */
export function fanToken(booth: Booth, t: Ticket): string | null {
  if (t.status !== 'called' && t.status !== 'live') return null;
  return booth.tokens.mint({
    room: booth.room,
    identity: fanIdentity(t),
    name: t.name,
    ttl: 60, // seconds to join; people already in the room stay connected
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    // Check this fan's video whatever the project's default is.
    moderation: true,
  });
}

/** The talent's token: camera and microphone for the whole event; the page asks again to reconnect. */
export function talentToken(booth: Booth): string {
  return booth.tokens.mint({
    room: booth.room,
    identity: TALENT_IDENTITY,
    name: 'Talent',
    ttl: 300,
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  });
}

/** True for the REST API's not_found: the room is empty, or that person is not in it. */
export function notFound(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'not_found';
}

/** Ends a fan's turn: the ticket is used, and they leave the room. The ban keeps their token from bringing them back. */
export async function endTurn(booth: Booth, t: Ticket): Promise<void> {
  await save(booth.store, { ...t, status: 'used' });
  await booth.store.set('turn', '');
  await booth.store.remove('queue', t.id);
  try {
    await booth.rest.participants.remove(booth.room, fanIdentity(t), { ban: true });
  } catch (err) {
    if (!notFound(err)) throw err; // they had already left
  }
}

async function inRoom(booth: Booth, identity: string): Promise<boolean> {
  try {
    const page = await booth.rest.participants.list(booth.room);
    return page.data.some((p) => p.identity === identity);
  } catch (err) {
    if (notFound(err)) return false; // the room is empty
    throw err;
  }
}

// purpleume:excerpt start
/**
 * Moves the event on. Every poll of the fans' and the talent's pages calls it,
 * so no timer process is needed. It starts the countdown once the called fan
 * is really in the room, ends the turn on time, and calls the next fan.
 */
export async function tick(booth: Booth, now = Date.now()): Promise<Ticket | null> {
  const { store, rest, room } = booth;
  let turn = await current(store);
  if (turn?.status === 'called') {
    const checked = (await store.get<number>('checkedAt')) ?? 0;
    if (now - checked >= CHECK_EVERY_MS) {
      await store.set('checkedAt', now);
      if (await inRoom(booth, fanIdentity(turn))) {
        turn = { ...turn, status: 'live', endsAt: now + turn.turnSeconds * 1000 };
        await save(store, turn);
        // Both pages show the same countdown from this end time.
        await rest.rooms.sendMessage(room, { topic: TURN_TOPIC, payload: JSON.stringify({ fan: fanIdentity(turn), endsAt: turn.endsAt }) });
      } else if (now - turn.calledAt > JOIN_WINDOW_MS) {
        // No show: they keep the ticket and can queue again.
        await save(store, { ...turn, status: 'unused' });
        await store.remove('queue', turn.id);
        await store.set('turn', '');
        turn = null;
      }
    }
  }
  if (turn?.status === 'live' && now >= turn.endsAt) {
    await endTurn(booth, turn);
    turn = null;
  }
  if (!turn && !(await isPaused(store))) {
    const next = (await queued(store))[0];
    if (next) {
      turn = { ...next, status: 'called', calledAt: now };
      await save(store, turn);
      await store.set('turn', turn.id);
    }
  }
  return turn;
}
// purpleume:excerpt end

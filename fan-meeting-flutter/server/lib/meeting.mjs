// The meet-and-greet: the talent stays in one room for the whole event, and
// fans with a ticket are let in one at a time. The queue and the clock are
// this server's; purpleUMe is told only who may join, and when a turn ends.
import { randomBytes, randomUUID } from 'node:crypto';

import { accessToken, notFound, rest } from './purpleume.mjs';

/** The event's room. Set MEET_ROOM to run several events from one project. */
export const meetRoom = () => process.env.MEET_ROOM || 'fan-meeting';
export const TALENT_IDENTITY = 'talent';
/** How long a called fan has to join before the next fan is called. */
export const JOIN_WINDOW_MS = 45_000;
/** How often, at most, the server asks purpleUMe whether the called fan has joined. */
const CHECK_EVERY_MS = 2_000;

export const fanIdentity = (t) => `fan-${t.id}`;
export const ticketById = (store, id) => store.get(`ticket:${id}`);
const save = (store, t) => store.set(`ticket:${t.id}`, t);

/** The ticket of a code, or null. The code is a random UUID: it cannot be guessed. */
export async function ticketByCode(store, code) {
  if (typeof code !== 'string' || !/^[0-9a-f-]{36}$/.test(code)) return null;
  const id = await store.get(`code:${code}`);
  return id ? ticketById(store, id) : null;
}

/** Stands in for your checkout: each ticket has a public id and a secret code. */
export async function issueTickets(store, count, turnSeconds) {
  const tickets = [];
  for (let i = 0; i < count; i++) {
    const t = { id: randomBytes(4).toString('hex'), code: randomUUID(), turnSeconds, status: 'unused', name: '', queuedAt: 0, calledAt: 0, endsAt: 0 };
    await save(store, t);
    await store.set(`code:${t.code}`, t.id);
    await store.append('tickets', t.id);
    tickets.push(t);
  }
  return tickets;
}

/** Puts an unused ticket in the queue under the name the talent will see. */
export async function redeem(store, t, name) {
  if (t.status !== 'unused') return t; // already queued: the same ticket opened again
  const queued = { ...t, status: 'queued', name, queuedAt: Date.now() };
  await save(store, queued);
  await store.append('queue', t.id);
  return queued;
}

export async function queued(store) {
  const ids = await store.list('queue');
  return (await Promise.all(ids.map((id) => ticketById(store, id)))).filter((t) => t?.status === 'queued');
}

export async function current(store) {
  const id = await store.get('turn');
  return id ? ticketById(store, id) : null;
}

/** The fan's token, only while it is their turn: a short ttl, the ticket's identity, video moderated. */
export function fanToken(t) {
  if (t.status !== 'called' && t.status !== 'live') return null;
  return accessToken().mint({
    room: meetRoom(),
    identity: fanIdentity(t),
    name: t.name,
    ttl: 60, // seconds to join; people already in the room stay connected
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    // Check this fan's video whatever the project's default is.
    moderation: true,
  });
}

/** The talent's token, for the whole event. */
export function talentToken() {
  return accessToken().mint({
    room: meetRoom(),
    identity: TALENT_IDENTITY,
    name: 'Talent',
    ttl: 300,
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  });
}

/** Ends a fan's turn: the ticket is used, and they leave the room. The ban keeps their token from bringing them back. */
export async function endTurn(store, t) {
  await save(store, { ...t, status: 'used' });
  await store.set('turn', '');
  await store.remove('queue', t.id);
  try {
    await rest().participants.remove(meetRoom(), fanIdentity(t), { ban: true });
  } catch (err) {
    if (!notFound(err)) throw err; // they had already left
  }
}

async function inRoom(identity) {
  try {
    const page = await rest().participants.list(meetRoom());
    return page.data.some((p) => p.identity === identity);
  } catch (err) {
    if (notFound(err)) return false; // the room is empty
    throw err;
  }
}

/**
 * Moves the event on. Every poll of the fans' and the talent's apps calls it,
 * so no timer process is needed. It starts the countdown once the called fan
 * is really in the room, ends the turn on time, and calls the next fan.
 */
export async function tick(store, now = Date.now()) {
  let turn = await current(store);
  if (turn?.status === 'called') {
    const checked = (await store.get('checkedAt')) ?? 0;
    if (now - checked >= CHECK_EVERY_MS) {
      await store.set('checkedAt', now);
      if (await inRoom(fanIdentity(turn))) {
        // Both apps count down to this end time, read from their next poll.
        turn = { ...turn, status: 'live', endsAt: now + turn.turnSeconds * 1000 };
        await save(store, turn);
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
    await endTurn(store, turn);
    turn = null;
  }
  if (!turn && !(await store.get('paused'))) {
    const next = (await queued(store))[0];
    if (next) {
      turn = { ...next, status: 'called', calledAt: now };
      await save(store, turn);
      await store.set('turn', turn.id);
    }
  }
  return turn;
}

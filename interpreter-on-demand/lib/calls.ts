// Calls, interpreters and requests: your data. A call is a purpleUMe room
// that two people are already in; an interpreter is offered the request,
// and only when they accept do they get a token for that room.
import { randomBytes, randomUUID } from 'node:crypto';

import { isHost } from './host';
import type { Kv } from './kv';
import { accessToken, notFound, rest } from './purpleume';

export const PAIRS = ['en-ja', 'en-es', 'en-zh', 'en-pt'] as const;
export type Pair = (typeof PAIRS)[number];
/** How long an interpreter has to answer an offer before it goes to the next one. */
export const OFFER_MS = 30_000;
/** An interpreter whose console has not asked for this long is not offered anything. */
export const SEEN_MS = 20_000;
/** Topic of the server's status messages to the callers. */
export const STATUS_TOPIC = 'interpreter';

export type RequestStatus = 'searching' | 'offered' | 'joining' | 'done';

export interface Call {
  id: string;
  /** Secret: in the guest's link. */
  code: string;
  room: string;
  createdAt: number;
  request: null | { pair: Pair; status: RequestStatus; interpreterId: string; offeredAt: number; declined: string[] };
  /** Interpreted minutes, one entry per interpreter who joined. */
  minutes: { interpreter: string; pair: Pair; minutes: number }[];
}

export interface Interpreter {
  id: string;
  name: string;
  pairs: Pair[];
  available: boolean;
  /** The call they are in, or "". */
  busy: string;
  seen: number;
}

export const interpreterIdentity = (id: string) => `interpreter-${id}`;
export const callById = (store: Kv, id: unknown) => (typeof id === 'string' ? store.get<Call>(`call:${id}`) : Promise.resolve(null));
export const saveCall = (store: Kv, c: Call) => store.set(`call:${c.id}`, c);
export const interpreterById = (store: Kv, id: string) => store.get<Interpreter>(`interpreter:${id}`);
export const saveInterpreter = (store: Kv, i: Interpreter) => store.set(`interpreter:${i.id}`, i);

export async function createCall(store: Kv): Promise<Call> {
  const id = randomBytes(4).toString('hex');
  const call: Call = { id, code: randomUUID(), room: `${process.env.ROOM_PREFIX || 'call-'}${id}`, createdAt: Date.now(), request: null, minutes: [] };
  await saveCall(store, call);
  await store.set(`code:${call.code}`, id);
  return call;
}

/**
 * The call a caller may act on: the host's cookie with the call's id, or the
 * guest's secret code. Null for anyone else.
 */
export async function callOf(store: Kv, request: Request, b: { id?: unknown; code?: unknown }): Promise<{ call: Call; role: 'host' | 'guest' } | null> {
  if (typeof b.code === 'string' && /^[0-9a-f-]{36}$/.test(b.code)) {
    const call = await callById(store, await store.get<string>(`code:${b.code}`));
    return call ? { call, role: 'guest' } : null;
  }
  if (isHost(request)) {
    const call = await callById(store, b.id);
    return call ? { call, role: 'host' } : null;
  }
  return null;
}

/** A caller's token: the host or the one guest of the link. */
export function callerToken(call: Call, role: 'host' | 'guest', name: string): string {
  return accessToken().mint({
    room: call.room,
    identity: role, // one guest per link: a second device replaces the first
    name,
    ttl: 300,
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  });
}

/** Tells the callers how the request goes. An empty room is fine. */
export async function tellCallers(call: Call, status: string, extra: Record<string, unknown> = {}): Promise<void> {
  try {
    await rest().rooms.sendMessage(call.room, { topic: STATUS_TOPIC, payload: JSON.stringify({ status, ...extra }) });
  } catch (err) {
    if (!notFound(err)) throw err;
  }
}

/**
 * Offers a searching request to the first available interpreter for the
 * pair who has not declined it; moves past an offer nobody answered in time.
 * Runs on every poll of the consoles and the calls. On several instances,
 * put a lock around it so one interpreter is never offered two calls.
 */
export async function advance(store: Kv, call: Call, now = Date.now()): Promise<Call> {
  const r = call.request;
  if (!r) return call;
  if (r.status === 'offered' && now - r.offeredAt > OFFER_MS) {
    r.declined.push(r.interpreterId);
    r.status = 'searching';
    r.interpreterId = '';
  }
  if (r.status === 'searching') {
    const ids = await store.list('interpreters');
    const all = (await Promise.all(ids.map((id) => interpreterById(store, id)))).filter((i): i is Interpreter => i !== null);
    const offered = new Set<string>();
    for (const otherId of await store.list('requests')) {
      const other = otherId === call.id ? null : await callById(store, otherId);
      if (other?.request?.status === 'offered') offered.add(other.request.interpreterId);
    }
    const pick = all.find((i) => i.available && !i.busy && i.pairs.includes(r.pair) && !r.declined.includes(i.id) && !offered.has(i.id) && now - i.seen < SEEN_MS);
    if (pick) Object.assign(r, { status: 'offered', interpreterId: pick.id, offeredAt: now });
  }
  await saveCall(store, call);
  return call;
}

// purpleume:excerpt start
/**
 * The interpreter accepts: they are marked busy, the callers are told, and
 * they get a token for the room that is already running.
 */
export async function accept(store: Kv, call: Call, who: Interpreter): Promise<string | null> {
  const r = call.request;
  if (r?.status !== 'offered' || r.interpreterId !== who.id) return null;
  r.status = 'joining';
  await saveCall(store, call);
  await saveInterpreter(store, { ...who, busy: call.id });
  await tellCallers(call, 'joining', { name: who.name, pair: r.pair });
  return interpreterToken(call, who);
}

/** Only for the interpreter of the call. The identity marks the role, so the callers' pages can place the tile. */
export function interpreterToken(call: Call, who: Interpreter): string | null {
  if (call.request?.status !== 'joining' || call.request.interpreterId !== who.id) return null;
  return accessToken().mint({
    room: call.room,
    identity: interpreterIdentity(who.id),
    name: `${who.name} (interpreter, ${call.request.pair})`,
    ttl: 300, // seconds to join; reconnects ask the token route again
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  });
}
// purpleume:excerpt end

/**
 * Ends the interpretation but not the call: records the minutes from the
 * time purpleUMe says the interpreter joined, removes them from the room
 * (when `remove`), and makes them available again.
 */
export async function release(store: Kv, call: Call, remove: boolean): Promise<boolean> {
  const r = call.request;
  if (!r || r.status === 'done') return false;
  if (r.interpreterId && r.status === 'joining') {
    const identity = interpreterIdentity(r.interpreterId);
    try {
      const inRoom = (await rest().participants.list(call.room)).data.find((p) => p.identity === identity);
      if (inRoom) call.minutes.push({ interpreter: r.interpreterId, pair: r.pair, minutes: Math.ceil((Date.now() - Date.parse(inRoom.joinedAt)) / 60_000) });
      if (inRoom && remove) await rest().participants.remove(call.room, identity);
    } catch (err) {
      if (!notFound(err)) throw err; // the room is empty
    }
    const who = await interpreterById(store, r.interpreterId);
    if (who) await saveInterpreter(store, { ...who, busy: '' });
  }
  r.status = 'done';
  await saveCall(store, call);
  await store.remove('requests', call.id);
  await tellCallers(call, 'released');
  return true;
}

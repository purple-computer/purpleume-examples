// The desk's own state: which hotel rooms have a guest (and so a working QR
// code), and the guests' requests to talk to the concierge. None of this is
// purpleUMe's: a guest gets a token only once the concierge answers.
import { randomBytes } from 'node:crypto';

import { kv, update } from './kv';
import { sessionOf } from './session';

/** The hotel's rooms. Your property system would list these. */
export const HOTEL_ROOMS = ['101', '102', '103', '201', '202', '203', '301', '302'];

/** A hotel room with a guest: the code printed on the card on the desk. */
export type Stay = { hotelRoom: string; code: string; since: number };

export type GuestRequest = {
  id: string;
  hotelRoom: string;
  /** The code the guest scanned: the request dies with the stay. */
  code: string;
  /** Video call, or voice only. */
  video: boolean;
  createdAt: number;
  status: 'waiting' | 'answered' | 'done';
  /** Set when the concierge answers: the room of this call. */
  room?: string;
  answeredAt?: number;
  endedAt?: number;
};

export type Visitor = { role: 'guest'; request: string } | { role: 'concierge' };

export const CONCIERGE_IDENTITY = 'concierge';
export const guestIdentity = (requestId: string) => `guest-${requestId}`;

export function visitorOf(request: Request): Visitor | null {
  return sessionOf<Visitor>(request);
}

const STAYS = 'stays';
const REQUESTS = 'requests';
/** How many requests are kept: the waiting ones, the current one and the latest finished ones. */
const KEEP = 100;

export async function stays(): Promise<Record<string, Stay>> {
  return (await kv().get<Record<string, Stay>>(STAYS)) ?? {};
}

/** The stay of a code, or null when no current guest has it (never issued, or checked out). */
export async function stayOf(code: string): Promise<Stay | null> {
  if (!/^[\w-]{16,64}$/.test(code)) return null;
  return Object.values(await stays()).find((s) => s.code === code) ?? null;
}

/** Check-in: a new random code for the room. The code of the previous guest stops working. */
export async function checkIn(hotelRoom: string, now = Date.now()): Promise<Stay> {
  const stay: Stay = { hotelRoom, code: randomBytes(18).toString('base64url'), since: now };
  await update<Record<string, Stay>>(kv(), STAYS, {}, (all) => ({ ...all, [hotelRoom]: stay }));
  return stay;
}

/** Checkout: the code stops working and the room's open requests end. Returns the rooms of calls to close. */
export async function checkOut(hotelRoom: string, now = Date.now()): Promise<string[]> {
  await update<Record<string, Stay>>(kv(), STAYS, {}, ({ [hotelRoom]: _gone, ...rest }) => rest);
  const closing: string[] = [];
  await changeRequests((list) =>
    list.map((r) => {
      if (r.hotelRoom !== hotelRoom || r.status === 'done') return r;
      if (r.room) closing.push(r.room);
      return { ...r, status: 'done', endedAt: now };
    }),
  );
  return closing;
}

export async function requests(): Promise<GuestRequest[]> {
  return (await kv().get<GuestRequest[]>(REQUESTS)) ?? [];
}

export async function requestById(id: string): Promise<GuestRequest | null> {
  return (await requests()).find((r) => r.id === id) ?? null;
}

async function changeRequests(fn: (list: GuestRequest[]) => GuestRequest[]): Promise<GuestRequest[]> {
  return update<GuestRequest[]>(kv(), REQUESTS, [], (list) => {
    const next = fn(list);
    // Keep every open request and the newest finished ones.
    const open = next.filter((r) => r.status !== 'done');
    const done = next.filter((r) => r.status === 'done').slice(-Math.max(0, KEEP - open.length));
    return next.filter((r) => r.status !== 'done' || done.includes(r));
  });
}

/** A guest asks for the concierge. */
export async function addRequest(stay: Stay, video: boolean, now = Date.now()): Promise<GuestRequest> {
  const r: GuestRequest = { id: crypto.randomUUID(), hotelRoom: stay.hotelRoom, code: stay.code, video, createdAt: now, status: 'waiting' };
  await changeRequests((list) => [...list, r]);
  return r;
}

/** The call the concierge is in, if any: one at a time. */
export async function current(): Promise<GuestRequest | null> {
  return (await requests()).find((r) => r.status === 'answered') ?? null;
}

/**
 * The concierge answers a waiting request: it gets a new room name. Null when
 * the request is not waiting any more, or the concierge is already in a call.
 */
export async function answer(id: string, now = Date.now()): Promise<GuestRequest | null> {
  let answered: GuestRequest | null = null;
  await changeRequests((list) => {
    if (list.some((r) => r.status === 'answered')) return list;
    return list.map((r) => {
      if (r.id !== id || r.status !== 'waiting') return r;
      answered = { ...r, status: 'answered', room: `concierge-${crypto.randomUUID()}`, answeredAt: now };
      return answered;
    });
  });
  return answered;
}

/** Ends a request (the guest gave up, the call ended). Returns it as it was, or null. */
export async function finish(match: (r: GuestRequest) => boolean, now = Date.now()): Promise<GuestRequest | null> {
  let ended: GuestRequest | null = null;
  await changeRequests((list) =>
    list.map((r) => {
      if (r.status === 'done' || !match(r)) return r;
      ended = r;
      return { ...r, status: 'done', endedAt: now };
    }),
  );
  return ended;
}

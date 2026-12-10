// The routes of the tour server, written against the web's Request and
// Response: the same code runs as a Vercel Function (api/index.ts) and as a
// Node.js server (server.ts, for Docker and Railway).
//
// Agent:  POST /api/agent/sign-in, POST /api/tours (a new tour and its link),
//         POST /api/tours/end
// Buyer:  POST /api/tours/join (from the link)
// Both:   POST /api/token
import { randomBytes } from 'node:crypto';

import { bearer, body, cleanName, handle, json, passcodeMatches } from './http.js';
import { closeRoom, tourToken } from './purpleume.js';
import { seal, unseal } from './seal.js';

type Agent = { role: 'agent'; identity: string; name: string };
type Buyer = { role: 'buyer'; identity: string; name: string; room: string };
type Tour = { room: string; address: string };

/** A session lasts a working day; a tour link, two days from when it was made. */
const SESSION_SECONDS = 12 * 3600;
const TOUR_SECONDS = 48 * 3600;

const agentOf = (request: Request) => {
  const s = unseal<Agent>('session', bearer(request));
  return s?.role === 'agent' ? s : null;
};
const tourOf = (value: unknown) => unseal<Tour>('tour', value);
const id = (prefix: string) => `${prefix}-${randomBytes(6).toString('hex')}`;

/** A place name: trimmed, without control characters, at most 80 characters. */
export function cleanAddress(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 80);
}

export async function app(request: Request): Promise<Response> {
  const { pathname, origin } = new URL(request.url);
  if (pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } });
  if (request.method !== 'POST') return json({ error: 'not found' }, 404);

  return handle(async () => {
    const data = await body(request);

    // The agent signs in with a name and the passcode, a stand-in for your
    // sign-in. The server makes the identity.
    if (pathname === '/api/agent/sign-in') {
      if (!passcodeMatches('AGENT_PASSCODE', data.passcode)) return json({ error: 'wrong passcode' }, 403);
      const name = cleanName(data.name);
      if (!name) return json({ error: 'enter your name' }, 400);
      const agent: Agent = { role: 'agent', identity: id('agent'), name };
      return json({ session: seal('session', agent, SESSION_SECONDS) });
    }

    // A new tour: a room of its own, and the link the agent sends to buyers.
    // The link carries the sealed tour after the #, so it never reaches a
    // server log. Whoever has the link can watch: send it to invited buyers
    // only, or check them against your bookings in /api/tours/join.
    if (pathname === '/api/tours') {
      if (!agentOf(request)) return json({ error: 'sign in first' }, 401);
      const address = cleanAddress(data.address);
      if (!address) return json({ error: 'enter the address' }, 400);
      const tour = seal<Tour>('tour', { room: id('tour'), address }, TOUR_SECONDS);
      return json({ tour, address, link: `${origin}/#${tour}` });
    }

    // A buyer opens the link and enters a name.
    if (pathname === '/api/tours/join') {
      const tour = tourOf(data.tour);
      if (!tour) return json({ error: 'this tour link is not valid any more' }, 404);
      const name = cleanName(data.name);
      if (!name) return json({ error: 'enter your name' }, 400);
      const buyer: Buyer = { role: 'buyer', identity: id('buyer'), name, room: tour.room };
      return json({ session: seal('session', buyer, SESSION_SECONDS), address: tour.address });
    }

    // A token for the session's tour. Asked again on every reconnect.
    if (pathname === '/api/token') {
      const agent = agentOf(request);
      if (agent) {
        const tour = tourOf(data.tour);
        if (!tour) return json({ error: 'this tour is not valid any more' }, 404);
        return json({ token: tourToken(tour.room, 'agent', agent) });
      }
      const buyer = unseal<Buyer>('session', bearer(request));
      if (buyer?.role !== 'buyer') return json({ error: 'open the tour link first' }, 401);
      return json({ token: tourToken(buyer.room, 'buyer', buyer) });
    }

    // End the tour for everyone: the room closes and every app disconnects.
    if (pathname === '/api/tours/end') {
      if (!agentOf(request)) return json({ error: 'sign in first' }, 401);
      const tour = tourOf(data.tour);
      if (!tour) return json({ error: 'this tour is not valid any more' }, 404);
      await closeRoom(tour.room);
      return json({ ok: true });
    }

    return json({ error: 'not found' }, 404);
  });
}

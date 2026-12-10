// The routes of the live tour server, written against the web's Request and
// Response: the same code runs as a Vercel Function (api/index.ts) and as a
// Node.js server (server.ts, for Docker and Railway).
//
// Guide:  POST /api/guide/sign-in, POST /api/tours (a new tour),
//         POST /api/tickets (a ticket for a viewer), POST /api/tours/end
// Viewer: POST /api/tickets/redeem (with the ticket, from the app)
// Both:   POST /api/token
import { randomBytes } from 'node:crypto';

import { bearer, body, cleanName, handle, json, passcodeMatches } from './http.js';
import { closeRoom, liveToken } from './purpleume.js';
import { seal, unseal } from './seal.js';

type Guide = { role: 'guide'; identity: string; name: string };
type Viewer = { role: 'viewer'; identity: string; name: string; room: string };
type Tour = { room: string; title: string };
type Ticket = { room: string; title: string; no: string };

const SESSION_SECONDS = 12 * 3600;
/** A tour can be sold for a week; a ticket lasts as long. */
const TOUR_SECONDS = 7 * 24 * 3600;

/** The app opens tickets sent as links with this scheme (AndroidManifest.xml, Info.plist). */
export const TICKET_LINK = 'livetour://ticket#';

const guideOf = (request: Request) => {
  const s = unseal<Guide>('session', bearer(request));
  return s?.role === 'guide' ? s : null;
};
const tourOf = (value: unknown) => unseal<Tour>('tour', value);
const hex = () => randomBytes(6).toString('hex');

/** A tour title: trimmed, without control characters, at most 80 characters. */
export function cleanTitle(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 80);
}

export async function app(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } });
  if (request.method !== 'POST') return json({ error: 'not found' }, 404);

  return handle(async () => {
    const data = await body(request);

    // The guide signs in with a name and the passcode, a stand-in for your
    // sign-in. The server makes the identity.
    if (pathname === '/api/guide/sign-in') {
      if (!passcodeMatches('GUIDE_PASSCODE', data.passcode)) return json({ error: 'wrong passcode' }, 403);
      const name = cleanName(data.name);
      if (!name) return json({ error: 'enter your name' }, 400);
      const guide: Guide = { role: 'guide', identity: `guide-${hex()}`, name };
      return json({ session: seal('session', guide, SESSION_SECONDS) });
    }

    // A new tour: a room of its own. In your application, tours come from
    // your schedule with their guide.
    if (pathname === '/api/tours') {
      if (!guideOf(request)) return json({ error: 'sign in first' }, 401);
      const title = cleanTitle(data.title);
      if (!title) return json({ error: 'enter the title' }, 400);
      return json({ tour: seal<Tour>('tour', { room: `live-${hex()}`, title }, TOUR_SECONDS), title });
    }

    // A ticket for one viewer. Here the guide makes it; in your application,
    // your shop makes it once the payment is confirmed (the payment
    // provider's webhook, or the store's receipt checked on your server).
    if (pathname === '/api/tickets') {
      if (!guideOf(request)) return json({ error: 'sign in first' }, 401);
      const tour = tourOf(data.tour);
      if (!tour) return json({ error: 'this tour is not valid any more' }, 404);
      const ticket = seal<Ticket>('ticket', { room: tour.room, title: tour.title, no: hex() }, TOUR_SECONDS);
      return json({ ticket, link: `${TICKET_LINK}${ticket}` });
    }

    // The viewer's app sends the ticket and a name. The server makes the
    // identity; nobody without a ticket gets a token.
    if (pathname === '/api/tickets/redeem') {
      const ticket = unseal<Ticket>('ticket', data.ticket);
      if (!ticket) return json({ error: 'this ticket is not valid' }, 403);
      const name = cleanName(data.name);
      if (!name) return json({ error: 'enter your name' }, 400);
      // One identity per ticket: the same ticket on a second phone replaces
      // the first, so a ticket cannot be shared with a crowd.
      const viewer: Viewer = { role: 'viewer', identity: `viewer-${ticket.no}`, name, room: ticket.room };
      return json({ session: seal('session', viewer, SESSION_SECONDS), title: ticket.title });
    }

    // A token for the session's tour. Asked again on every reconnect.
    if (pathname === '/api/token') {
      const guide = guideOf(request);
      if (guide) {
        const tour = tourOf(data.tour);
        if (!tour) return json({ error: 'this tour is not valid any more' }, 404);
        return json({ token: liveToken(tour.room, 'guide', guide) });
      }
      const viewer = unseal<Viewer>('session', bearer(request));
      if (viewer?.role !== 'viewer') return json({ error: 'a ticket is needed' }, 403);
      return json({ token: liveToken(viewer.room, 'viewer', viewer) });
    }

    // The guide finishes: the room closes and every viewer sees the end screen.
    if (pathname === '/api/tours/end') {
      if (!guideOf(request)) return json({ error: 'sign in first' }, 401);
      const tour = tourOf(data.tour);
      if (!tour) return json({ error: 'this tour is not valid any more' }, 404);
      await closeRoom(tour.room);
      return json({ ok: true });
    }

    return json({ error: 'not found' }, 404);
  });
}

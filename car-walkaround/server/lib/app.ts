// The routes of the walkaround server, written against the web's Request and
// Response: the same code runs as a Vercel Function (api/index.ts) and as a
// Node.js server (server.ts, for Docker and Railway).
//
// Salesperson: POST /api/sales/sign-in, POST /api/walkarounds (a new
//              walkaround and its link), POST /api/walkarounds/end
// Buyer:       POST /api/walkarounds/join (from the link)
// Both:        POST /api/token
// purpleUMe:   POST /api/webhooks (room.started and room.finished)
import { randomBytes } from 'node:crypto';

import { bearer, body, cleanName, handle, json, passcodeMatches } from './http.js';
import { closeRoom, walkaroundToken } from './purpleume.js';
import { seal, unseal } from './seal.js';
import { cleanVehicle, ROOM_PREFIX } from './walkarounds.js';
import { webhook } from './webhooks.js';

type Sales = { role: 'sales'; identity: string; name: string };
type Buyer = { role: 'buyer'; identity: string; name: string; room: string };
type Walkaround = { room: string; vehicle: string };

/** A session lasts a working day; a walkaround link, two days from when it was made. */
const SESSION_SECONDS = 12 * 3600;
const LINK_SECONDS = 48 * 3600;

const salesOf = (request: Request) => {
  const s = unseal<Sales>('session', bearer(request));
  return s?.role === 'sales' ? s : null;
};
const walkaroundOf = (value: unknown) => unseal<Walkaround>('walkaround', value);
const hex = () => randomBytes(6).toString('hex');

export async function app(request: Request): Promise<Response> {
  const { pathname, origin } = new URL(request.url);
  if (pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } });
  if (request.method !== 'POST') return json({ error: 'not found' }, 404);

  return handle(async () => {
    // Webhooks first: the signature is checked on the raw body.
    if (pathname === '/api/webhooks') return webhook(request);
    const data = await body(request);

    // The salesperson signs in with a name and the passcode, a stand-in for
    // your sign-in. The server makes the identity.
    if (pathname === '/api/sales/sign-in') {
      if (!passcodeMatches('SALES_PASSCODE', data.passcode)) return json({ error: 'wrong passcode' }, 403);
      const name = cleanName(data.name);
      if (!name) return json({ error: 'enter your name' }, 400);
      const sales: Sales = { role: 'sales', identity: `sales-${hex()}`, name };
      return json({ session: seal('session', sales, SESSION_SECONDS) });
    }

    // A new walkaround: a room of its own, and the link for the buyer. The
    // link carries the sealed walkaround after the #, so it never reaches a
    // server log. In your application, this is the appointment.
    if (pathname === '/api/walkarounds') {
      if (!salesOf(request)) return json({ error: 'sign in first' }, 401);
      const vehicle = cleanVehicle(data.vehicle);
      if (!vehicle) return json({ error: 'enter the vehicle' }, 400);
      const walkaround = seal<Walkaround>('walkaround', { room: `${ROOM_PREFIX}${hex()}`, vehicle }, LINK_SECONDS);
      return json({ walkaround, vehicle, link: `${origin}/#${walkaround}` });
    }

    // The buyer opens the link and enters a name.
    if (pathname === '/api/walkarounds/join') {
      const w = walkaroundOf(data.walkaround);
      if (!w) return json({ error: 'this link is not valid any more' }, 404);
      const name = cleanName(data.name);
      if (!name) return json({ error: 'enter your name' }, 400);
      const buyer: Buyer = { role: 'buyer', identity: `buyer-${hex()}`, name, room: w.room };
      return json({ session: seal('session', buyer, SESSION_SECONDS), vehicle: w.vehicle });
    }

    // A token for the session's walkaround. Asked again on every reconnect.
    if (pathname === '/api/token') {
      const sales = salesOf(request);
      if (sales) {
        const w = walkaroundOf(data.walkaround);
        if (!w) return json({ error: 'this walkaround is not valid any more' }, 404);
        return json({ token: walkaroundToken(w.room, 'sales', sales) });
      }
      const buyer = unseal<Buyer>('session', bearer(request));
      if (buyer?.role !== 'buyer') return json({ error: 'open the link first' }, 401);
      return json({ token: walkaroundToken(buyer.room, 'buyer', buyer) });
    }

    // End the walkaround for both: the room closes.
    if (pathname === '/api/walkarounds/end') {
      if (!salesOf(request)) return json({ error: 'sign in first' }, 401);
      const w = walkaroundOf(data.walkaround);
      if (!w) return json({ error: 'this walkaround is not valid any more' }, 404);
      await closeRoom(w.room);
      return json({ ok: true });
    }

    return json({ error: 'not found' }, 404);
  });
}

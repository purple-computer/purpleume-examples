// The routes of the inspection server, written against the web's Request and
// Response: the same code runs as a Vercel Function (api/index.ts) and as a
// Node.js server (server.ts, for Docker and Railway).
//
// Adjuster: POST /api/adjuster/sign-in, POST /api/inspections (a new
//           inspection and the code for the customer), POST /api/inspections/end
// Customer: POST /api/inspections/join (with the code, from the app)
// Both:     POST /api/token
import { randomBytes } from 'node:crypto';

import { bearer, body, cleanName, handle, json, passcodeMatches } from './http.js';
import { closeRoom, inspectionToken } from './purpleume.js';
import { seal, unseal } from './seal.js';

type Adjuster = { role: 'adjuster'; identity: string; name: string };
type Customer = { role: 'customer'; identity: string; room: string; claim: string };
type Inspection = { room: string; claim: string };

/** A session lasts a working day; the customer's code, three days from when it was made. */
const SESSION_SECONDS = 12 * 3600;
const CODE_SECONDS = 72 * 3600;

/** The app opens links with this scheme (AndroidManifest.xml, Info.plist). */
export const APP_LINK = 'videoinspection://inspection#';

const adjusterOf = (request: Request) => {
  const s = unseal<Adjuster>('session', bearer(request));
  return s?.role === 'adjuster' ? s : null;
};
const inspectionOf = (value: unknown) => unseal<Inspection>('inspection', value);
const hex = () => randomBytes(6).toString('hex');

/** A claim number: letters, digits and dashes, at most 32. */
export function cleanClaim(value: unknown): string {
  if (typeof value !== 'string') return '';
  const v = value.trim().toUpperCase();
  return /^[A-Z0-9-]{1,32}$/.test(v) ? v : '';
}

export async function app(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } });
  if (request.method !== 'POST') return json({ error: 'not found' }, 404);

  return handle(async () => {
    const data = await body(request);

    // The adjuster signs in on the console with a name and the passcode, a
    // stand-in for your staff sign-in.
    if (pathname === '/api/adjuster/sign-in') {
      if (!passcodeMatches('ADJUSTER_PASSCODE', data.passcode)) return json({ error: 'wrong passcode' }, 403);
      const name = cleanName(data.name);
      if (!name) return json({ error: 'enter your name' }, 400);
      const adjuster: Adjuster = { role: 'adjuster', identity: `adjuster-${hex()}`, name };
      return json({ session: seal('session', adjuster, SESSION_SECONDS) });
    }

    // A new inspection for a claim: a room of its own, and a code the
    // customer opens in the app. In your application, check here that the
    // claim is assigned to this adjuster, and send the link to the customer
    // the way you reach them (text message, email, your app's inbox).
    if (pathname === '/api/inspections') {
      if (!adjusterOf(request)) return json({ error: 'sign in first' }, 401);
      const claim = cleanClaim(data.claim);
      if (!claim) return json({ error: 'claim number: letters, digits and -, up to 32' }, 400);
      const inspection = seal<Inspection>('inspection', { room: `claim-${claim.toLowerCase()}-${hex()}`, claim }, CODE_SECONDS);
      return json({ inspection, claim, appLink: `${APP_LINK}${inspection}` });
    }

    // The customer's app sends the code. The server makes the identity.
    if (pathname === '/api/inspections/join') {
      const inspection = inspectionOf(data.inspection);
      if (!inspection) return json({ error: 'this inspection code is not valid any more' }, 404);
      const customer: Customer = { role: 'customer', identity: `customer-${hex()}`, room: inspection.room, claim: inspection.claim };
      return json({ session: seal('session', customer, SESSION_SECONDS), claim: inspection.claim });
    }

    // A token for the session's inspection. Asked again on every reconnect.
    if (pathname === '/api/token') {
      const adjuster = adjusterOf(request);
      if (adjuster) {
        const inspection = inspectionOf(data.inspection);
        if (!inspection) return json({ error: 'this inspection is not valid any more' }, 404);
        return json({ token: inspectionToken(inspection.room, 'adjuster', adjuster) });
      }
      const customer = unseal<Customer>('session', bearer(request));
      if (customer?.role !== 'customer') return json({ error: 'open the inspection code first' }, 401);
      return json({ token: inspectionToken(customer.room, 'customer', { identity: customer.identity, name: `Claim ${customer.claim}` }) });
    }

    // The adjuster ends the inspection: the room closes and the app returns
    // to its start screen.
    if (pathname === '/api/inspections/end') {
      if (!adjusterOf(request)) return json({ error: 'sign in first' }, 401);
      const inspection = inspectionOf(data.inspection);
      if (!inspection) return json({ error: 'this inspection is not valid any more' }, 404);
      await closeRoom(inspection.room);
      return json({ ok: true });
    }

    return json({ error: 'not found' }, 404);
  });
}

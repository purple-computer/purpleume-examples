// The routes of the clinic server, written against the web's Request and
// Response: the same code runs as a Vercel Function (api/index.ts) and as a
// Node.js server (server.ts, for Docker and Railway).
//
// Clinician:  POST /api/clinic/sign-in, GET|POST /api/clinic/visits,
//             POST /api/clinic/visits/<id>/admit|end|token
// Patient:    POST /api/visits/<id>/check-in, GET /api/visits/<id>/status,
//             POST /api/visits/<id>/token
import { randomUUID } from 'node:crypto';

import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';

import { ConfigError } from './errors.js';
import { bearer, body, cleanName, handle, json, passcodeMatches } from './http.js';
import { kv } from './kv.js';
import { seal, unseal } from './session.js';
import { admit, checkIn, createVisit, endVisit, forClinic, getVisit, listVisits, roomOf, TOKEN_TTL, type Refusal } from './visits.js';

export const CLINICIAN_IDENTITY = 'clinician';
type Clinician = { role: 'clinician' };
type Patient = { visit: string; identity: string; name: string };

function apiSecret(): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

let signer: { secret: string; token: AccessToken } | undefined;
function accessToken(): AccessToken {
  const secret = apiSecret();
  if (signer?.secret !== secret) signer = { secret, token: new AccessToken({ apiSecret: secret }) };
  return signer.token;
}

/** What the routes use of the REST client; the tests pass a stand-in. */
export type Rest = Pick<PurpleumeClient, 'rooms'>;
let client: Rest | undefined;
function rest(): Rest {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
export function setRest(c: Rest): void {
  client = c;
}

const REFUSED: Record<Refusal, [number, string]> = {
  missing: [404, 'no such visit'],
  ended: [410, 'this visit has ended'],
  taken: [409, 'someone else has checked in for this visit'],
  not_waiting: [409, 'nobody is waiting for this visit'],
};
const refused = (r: Refusal) => json({ error: REFUSED[r][1] }, REFUSED[r][0]);

function mint(room: string, identity: string, name: string): string {
  return accessToken().mint({
    room,
    identity,
    name,
    ttl: TOKEN_TTL,
    // Written out: a token without grants allows everything. The Flutter SDK
    // publishes the camera and the microphone and sends no messages.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  });
}

export async function app(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } });
  const method = request.method;

  return handle(async () => {
    // POST /api/clinic/sign-in { passcode }: stands in for your clinicians'
    // sign-in. The app keeps the session and sends it as Bearer.
    if (method === 'POST' && pathname === '/api/clinic/sign-in') {
      if (!passcodeMatches('CLINICIAN_PASSCODE', (await body(request)).passcode)) return json({ error: 'wrong passcode' }, 403);
      const clinician: Clinician = { role: 'clinician' };
      return json({ session: seal(clinician) });
    }

    if (pathname.startsWith('/api/clinic/')) {
      if (unseal<Clinician>(bearer(request))?.role !== 'clinician') return json({ error: 'sign in as a clinician' }, 401);

      if (pathname === '/api/clinic/visits') {
        // GET: the visits, newest first, with who is waiting and since when.
        if (method === 'GET') return json({ visits: (await listVisits(kv())).map(forClinic), now: Date.now() });
        // POST: a new visit. The clinician sends its id to the patient.
        if (method === 'POST') return json(forClinic(await createVisit(kv(), Date.now())), 201);
      }

      const m = pathname.match(/^\/api\/clinic\/visits\/([^/]+)\/(admit|end|token)$/);
      if (method === 'POST' && m) {
        const [, id, action] = m;
        if (action === 'admit') {
          // From now on the patient's token route answers with a token.
          const result = await admit(kv(), id, Date.now());
          return 'error' in result ? refused(result.error) : json(forClinic(result.visit));
        }
        if (action === 'end') {
          // The visit first, so that nobody gets a new token, then the room,
          // which disconnects both sides.
          const result = await endVisit(kv(), id, Date.now());
          if ('error' in result) return refused(result.error);
          try {
            await rest().rooms.close(roomOf(id));
          } catch (err) {
            // not_found: nobody was in the room, so it had ended by itself.
            if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
          }
          return json(forClinic(result.visit));
        }
        // token: the clinician may join before admitting the patient.
        const visit = await getVisit(kv(), id);
        if (!visit) return refused('missing');
        if (visit.status === 'ended') return refused('ended');
        return json({ token: mint(roomOf(visit.id), CLINICIAN_IDENTITY, 'Clinician') });
      }
      return json({ error: 'not found' }, 404);
    }

    const m = pathname.match(/^\/api\/visits\/([^/]+)\/(check-in|status|token)$/);
    if (!m) return json({ error: 'not found' }, 404);
    const [, id, action] = m;

    // POST /api/visits/<id>/check-in { name }: the patient arrives in the
    // waiting room. The server makes the identity and seals it, with the
    // visit, into the session the app keeps. The first patient to check in
    // owns the visit; the same patient may check in again.
    if (method === 'POST' && action === 'check-in') {
      const name = cleanName((await body(request)).name);
      if (!name) return json({ error: 'enter your name' }, 400);
      const before = unseal<Patient>(bearer(request));
      const patient: Patient = { visit: id, identity: before?.visit === id ? before.identity : `patient-${randomUUID()}`, name };
      const result = await checkIn(kv(), id, patient.identity, name, Date.now());
      if ('error' in result) return refused(result.error);
      return json({ status: result.visit.status, session: seal(patient) });
    }

    const patient = unseal<Patient>(bearer(request));
    if (!patient || patient.visit !== id) return json({ error: 'check in first' }, 401);
    const visit = await getVisit(kv(), id);
    if (!visit) return refused('missing');
    if (visit.patient !== patient.identity) return refused('taken');

    // GET /api/visits/<id>/status: the waiting room asks this every few
    // seconds until the clinician has admitted the patient.
    if (method === 'GET' && action === 'status') return json({ status: visit.status });

    // POST /api/visits/<id>/token: the patient's token, only once the
    // clinician has admitted this patient, and none after the visit ended.
    // The waiting room lives here: an app that calls this early gets nothing.
    if (method === 'POST' && action === 'token') {
      if (visit.status === 'ended') return refused('ended');
      if (visit.status !== 'admitted') return json({ error: 'please wait: the clinician has not admitted you yet' }, 403);
      return json({ token: mint(roomOf(visit.id), patient.identity, patient.name) });
    }
    return json({ error: 'not found' }, 404);
  });
}

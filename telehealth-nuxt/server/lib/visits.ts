// What the visit routes decide, with no Nuxt or h3 in it, so the tests can
// call it with a memory store and a stand-in for the REST API. The routes in
// server/api check the cookies and pass the session in.
import { randomUUID } from 'node:crypto';

import type { AccessToken, PurpleumeClient } from '@purpleume/server';

import { cleanName, newVisitId, roomOf, type Clinician, type Patient } from './session';
import type { Store, Visit } from './store';
import { mintVisitToken } from './tokens';

export interface Deps {
  secret: string;
  store: Store;
  tokens: AccessToken;
  /** Only rooms.close is used: End visit. */
  rest: Pick<PurpleumeClient, 'rooms'>;
  now?: () => number;
}

export interface Answer {
  status: number;
  body: Record<string, unknown>;
  /** A patient session to put in the cookie. */
  patient?: Patient;
}

const no = (status: number, error: string): Answer => ({ status, body: { error } });
const NO_VISIT = no(404, 'no such visit');

/** A visit as the clinic page shows it: without the patient's identity, with the link's path. */
export function forClinic(v: Visit) {
  const { patient: _patient, ...rest } = v;
  return { ...rest, path: `/visit/${v.id}` };
}

export async function createVisit(d: Deps): Promise<Answer> {
  const visit = await d.store.create(newVisitId(d.secret), (d.now ?? Date.now)());
  return { status: 200, body: forClinic(visit) };
}

export async function listForClinic(d: Deps): Promise<Answer> {
  const visits = await d.store.list();
  return { status: 200, body: { visits: visits.map(forClinic), now: (d.now ?? Date.now)() } };
}

const REFUSED = {
  missing: [404, 'no such visit'],
  ended: [410, 'this visit has ended'],
  taken: [409, 'someone else has checked in for this visit'],
  not_waiting: [409, 'not waiting'],
} as const;

/**
 * The patient arrives in the waiting room. The server makes the identity
 * and returns it for the signed cookie; the first patient to check in owns
 * the visit.
 */
export async function checkIn(d: Deps, id: string, current: Patient | null, rawName: unknown): Promise<Answer> {
  if (!roomOf(d.secret, id)) return NO_VISIT;
  const name = cleanName(rawName);
  if (!name) return no(400, 'enter your name');
  const patient: Patient = { visit: id, identity: current?.visit === id ? current.identity : `patient-${randomUUID()}`, name };
  const result = await d.store.checkIn(id, patient.identity, name, (d.now ?? Date.now)());
  if ('error' in result) {
    const [status, error] = REFUSED[result.error];
    return no(status, error);
  }
  return { status: 200, body: { status: result.visit.status }, patient };
}

/** The waiting room asks this every few seconds until it is admitted. */
export async function visitStatus(d: Deps, id: string, patient: Patient | null): Promise<Answer> {
  if (!roomOf(d.secret, id)) return NO_VISIT;
  if (patient?.visit !== id) return no(401, 'check in first');
  const visit = await d.store.get(id);
  if (!visit) return NO_VISIT;
  if (visit.patient !== patient.identity) return no(409, 'someone else has checked in for this visit');
  return { status: 200, body: { status: visit.status } };
}

/** The patient's token: only once the clinician has admitted this patient. */
export async function patientToken(d: Deps, id: string, patient: Patient | null): Promise<Answer> {
  // purpleume:excerpt start
  const room = roomOf(d.secret, id); // from the signed visit id
  if (!room) return NO_VISIT;
  if (patient?.visit !== id) return no(401, 'check in first');

  // The waiting room: no token until the clinician has pressed Admit for
  // this patient, and none after the visit has ended. getToken calls this
  // again on a reconnect, so the same checks run every time.
  const visit = await d.store.get(id);
  if (!visit || visit.patient !== patient.identity) return no(403, 'not your visit');
  if (visit.status === 'ended') return no(410, 'this visit has ended');
  if (visit.status !== 'admitted') return no(403, 'please wait: the clinician has not admitted you yet');

  // The identity comes from the signed cookie, never from the page.
  return { status: 200, body: { token: mintVisitToken(d.tokens, room, patient.identity, patient.name) } };
  // purpleume:excerpt end
}

/** The clinician's token for the visit's room, until the visit has ended. */
export async function clinicianToken(d: Deps, id: string, clinician: Clinician): Promise<Answer> {
  const room = roomOf(d.secret, id);
  const visit = room ? await d.store.get(id) : null;
  if (!room || !visit) return NO_VISIT;
  if (visit.status === 'ended') return no(410, 'this visit has ended');
  return { status: 200, body: { token: mintVisitToken(d.tokens, room, clinician.identity, clinician.name) } };
}

/** Admit: from now on the patient's token route answers with a token. */
export async function admit(d: Deps, id: string): Promise<Answer> {
  if (!roomOf(d.secret, id)) return NO_VISIT;
  const result = await d.store.admit(id, (d.now ?? Date.now)());
  if ('error' in result) return result.error === 'missing' ? NO_VISIT : no(409, 'nobody is waiting for this visit');
  return { status: 200, body: forClinic(result.visit) };
}

/**
 * End visit: the status says ended, so no new token is minted, and closing
 * the room disconnects both people.
 */
export async function endVisit(d: Deps, id: string): Promise<Answer> {
  const room = roomOf(d.secret, id);
  if (!room) return NO_VISIT;
  const result = await d.store.end(id, (d.now ?? Date.now)());
  if ('error' in result) return NO_VISIT;
  try {
    await d.rest.rooms.close(room);
  } catch (err) {
    // not_found: nobody was in the room, or it has ended already.
    if ((err as { code?: string }).code !== 'not_found') throw err;
  }
  return { status: 200, body: forClinic(result.visit) };
}

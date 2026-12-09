// Visits, their patient links and sessions, in this process's memory. Lost on
// restart and not shared between processes: run one instance (see the README).
import { createHash, randomBytes, randomUUID } from 'node:crypto';

/** How long a visit is kept after it was created. */
export const VISIT_SECONDS = 24 * 3600;

const hash = (value) => createHash('sha256').update(String(value)).digest('hex');

/**
 * A visit: { id, patientName, room, linkHash, state, createdAt, waitingSince,
 * startedAt, finishedAt, patientLeftAt, patientSession }.
 *
 * state: scheduled (the clinician created it), waiting (the patient's page is
 * in the waiting room), admitted (the clinician let them in), finished.
 */
export class Visits {
  #visits = new Map();

  constructor(now = Date.now) {
    this.now = now;
  }

  /** Creates a visit. Returns it with the key of the patient's link, which is not stored. */
  create(patientName) {
    this.sweep();
    const key = randomBytes(24).toString('base64url');
    const visit = {
      id: randomUUID(),
      patientName,
      room: `visit-${randomUUID()}`,
      linkHash: hash(key),
      state: 'scheduled',
      createdAt: this.now(),
      waitingSince: null,
      startedAt: null,
      finishedAt: null,
      patientLeftAt: null,
      patientSession: null,
    };
    this.#visits.set(visit.id, visit);
    return { visit: { ...visit }, key };
  }

  get(id) {
    const v = this.#visits.get(id);
    return v && v.createdAt + VISIT_SECONDS * 1000 > this.now() ? v : null;
  }

  byRoom(room) {
    for (const v of this.#visits.values()) if (v.room === room) return this.get(v.id);
    return null;
  }

  /** Every visit that has not expired, newest first. */
  list() {
    return [...this.#visits.values()].filter((v) => this.get(v.id)).sort((a, b) => b.createdAt - a.createdAt);
  }

  /**
   * Opens the patient's link: a new patient session for the visit, which
   * replaces any earlier one. Null when the link is unknown or the visit is over.
   */
  openLink(key) {
    const h = hash(key);
    const visit = this.list().find((v) => v.linkHash === h);
    if (!visit || visit.state === 'finished') return null;
    visit.patientSession = randomUUID();
    return visit.patientSession;
  }

  /** The visit of a patient session, or null. */
  ofPatient(session) {
    if (typeof session !== 'string' || !session) return null;
    return this.list().find((v) => v.patientSession === session) ?? null;
  }

  /** The patient's page is in the waiting room. */
  wait(visit) {
    if (visit.state !== 'scheduled') return false;
    visit.state = 'waiting';
    visit.waitingSince = this.now();
    return true;
  }

  /** The patient's page left the waiting room before being admitted. */
  stopWaiting(visit) {
    if (visit.state !== 'waiting') return false;
    visit.state = 'scheduled';
    visit.waitingSince = null;
    return true;
  }

  admit(visit) {
    if (visit.state !== 'waiting') return false;
    visit.state = 'admitted';
    return true;
  }

  finish(visit) {
    if (visit.state === 'finished') return false;
    visit.state = 'finished';
    visit.finishedAt ??= this.now();
    return true;
  }

  /** Forgets visits that have expired, so that memory does not grow. */
  sweep() {
    for (const [id, v] of this.#visits) if (v.createdAt + VISIT_SECONDS * 1000 <= this.now()) this.#visits.delete(id);
  }
}

/** A visit as the clinician's lobby shows it. */
export function lobbyView(v) {
  return {
    id: v.id,
    patientName: v.patientName,
    state: v.state,
    waitingSince: v.waitingSince,
    startedAt: v.startedAt,
    finishedAt: v.finishedAt,
    patientLeftAt: v.patientLeftAt,
  };
}

/** A name as typed by the clinician: control characters removed, at most 60 characters. */
export function cleanName(value) {
  if (typeof value !== 'string') return '';
  return [...value.normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim()].slice(0, 60).join('');
}

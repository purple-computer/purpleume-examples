// Interviews, their scorecards and recordings, kept in this process's memory.
// One instance only: they are lost on restart (see the README).
import { randomBytes } from 'node:crypto';

export const CRITERIA = ['Communication', 'Problem solving', 'Role knowledge', 'Collaboration'];
export const ID_RE = /^[0-9a-f]{10}$/;

/**
 * @typedef {{ name: string, scores: Record<string, number>, notes: string, updatedAt: number }} Scorecard
 * @typedef {{
 *   id: string, room: string, candidateName: string, position: string, createdAt: number,
 *   consentAt: number | null,
 *   recording: { state: 'off' | 'starting' | 'recording' | 'done' | 'failed', files: string[], error?: string },
 *   finishedAt: number | null,
 *   scorecards: Record<string, Scorecard>,
 * }} Interview
 */

/** @returns {Interview} */
export function newInterview(candidateName, position, now = Date.now()) {
  const id = randomBytes(5).toString('hex');
  // The room comes from the record, never from the browser.
  return { id, room: `interview-${id}`, candidateName, position, createdAt: now, consentAt: null, recording: { state: 'off', files: [] }, finishedAt: null, scorecards: {} };
}

export class Interviews {
  #byId = new Map();
  #seenEvents = new Set();

  add(interview) {
    this.#byId.set(interview.id, interview);
    // The newest 200 are kept.
    if (this.#byId.size > 200) this.#byId.delete(this.#byId.keys().next().value);
    return interview;
  }
  get(id) {
    return typeof id === 'string' && ID_RE.test(id) ? (this.#byId.get(id) ?? null) : null;
  }
  ofRoom(room) {
    const m = /^interview-([0-9a-f]{10})$/.exec(room ?? '');
    return m ? this.get(m[1]) : null;
  }
  /** Newest first. */
  list() {
    return [...this.#byId.values()].reverse();
  }
  /** True the first time an event id is seen. */
  firstDelivery(eventId) {
    if (this.#seenEvents.has(eventId)) return false;
    this.#seenEvents.add(eventId);
    if (this.#seenEvents.size > 10_000) this.#seenEvents.delete(this.#seenEvents.values().next().value);
    return true;
  }
}

/** A scorecard from the browser, checked: known criteria, whole scores 1 to 5, notes up to 5,000 characters. */
export function cleanScorecard(input, name, now = Date.now()) {
  if (typeof input !== 'object' || input === null) return null;
  const { scores, notes } = input;
  if (typeof notes !== 'string' || notes.length > 5000 || typeof scores !== 'object' || scores === null) return null;
  const clean = {};
  for (const [k, v] of Object.entries(scores)) {
    if (!CRITERIA.includes(k) || !Number.isInteger(v) || v < 1 || v > 5) return null;
    clean[k] = v;
  }
  return { name, scores: clean, notes, updatedAt: now };
}

/** The average of each criterion over the interviewers who scored it. */
export function summary(interview) {
  const out = {};
  for (const c of CRITERIA) {
    const given = Object.values(interview.scorecards)
      .map((s) => s.scores[c])
      .filter((v) => v !== undefined);
    out[c] = { average: given.length ? Math.round((given.reduce((a, b) => a + b, 0) / given.length) * 10) / 10 : null, count: given.length };
  }
  return out;
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
export function cleanText(value, max) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && [...text].length <= max && !CONTROL.test(text) ? text : null;
}

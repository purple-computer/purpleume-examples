// Checks of what a caller sends, without any I/O, so that they can be tested.
// The server passes on to purpleUMe only what these allow.

import { createHash, timingSafeEqual } from 'node:crypto';
import { isValidIdentity, isValidRegion, isValidRoom } from '@purpleume/server';

export const CATEGORIES = ['sexual', 'violence', 'dangerous'];
export const ACTIONS = ['notify', 'blur', 'block', 'disconnect'];
const BOOLEANS = ['enabled', 'allowTokenOverride', 'allowRemoteProcessing', 'allowExternalProcessing'];

// ---- The passcode ----

/**
 * True when the Authorization header is "Bearer <passcode>". Compares
 * digests, so that the time taken says nothing about the passcode.
 */
export function authorized(header, passcode) {
  const m = typeof header === 'string' ? header.match(/^Bearer (.+)$/) : null;
  if (!m) return false;
  return timingSafeEqual(digest(m[1]), digest(passcode));
}

function digest(s) {
  return createHash('sha256').update(s).digest();
}

// ---- Names ----

// The server SDK's own checks: what purpleUMe accepts as a room name, an
// identity and a region id.
export { isValidIdentity, isValidRoom };

/** A region from the query: undefined for the project's default, null when invalid. */
export function regionParam(v) {
  if (v === undefined || v === '') return undefined;
  return typeof v === 'string' && isValidRegion(v) ? v : null;
}

// ---- Incidents ----

/**
 * The query of GET /moderation/incidents, for `moderation.listIncidents`:
 * an object, or an error message.
 */
export function incidentQuery(query) {
  const q = { limit: 50 };
  const { room, since, cursor, limit, region } = query ?? {};
  if (room !== undefined && room !== '') {
    if (!isValidRoom(room)) return 'room: that is not a room name.';
    q.room = room;
  }
  if (since !== undefined && since !== '') {
    const t = typeof since === 'string' ? Date.parse(since) : NaN;
    if (Number.isNaN(t)) return 'since: that is not a time (use ISO 8601, for example 2026-12-01T00:00:00Z).';
    q.since = new Date(t).toISOString();
  }
  if (cursor !== undefined && cursor !== '') {
    if (typeof cursor !== 'string' || cursor.length > 512) return 'cursor: that is not a cursor.';
    q.cursor = cursor;
  }
  if (limit !== undefined && limit !== '') {
    const n = Number(limit);
    if (!Number.isInteger(n) || n < 1 || n > 200) return 'limit: a whole number from 1 to 200.';
    q.limit = n;
  }
  const r = regionParam(region);
  if (r === null) return 'region: that is not a region.';
  if (r) q.region = r;
  return q;
}

// ---- Settings ----

/**
 * Turns the body of PATCH /moderation/settings into a patch for
 * `moderation.updateSettings`: only known fields with valid values, or an
 * error message, so that nothing half-checked is sent.
 *
 * `allowDistillation` is left out on purpose: it is not offered on customer
 * traffic yet (see the moderation docs).
 */
export function settingsPatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Send a JSON object.';
  const patch = {};
  for (const key of Object.keys(body)) {
    if (![...BOOLEANS, 'mode', 'failMode', 'actions', 'thresholds', 'sources'].includes(key)) return `Unknown setting: ${key}.`;
  }
  for (const key of BOOLEANS) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'boolean') return `${key} must be true or false.`;
    patch[key] = body[key];
  }
  if (body.mode !== undefined) {
    if (body.mode !== 'auto' && body.mode !== 'fixed') return 'mode must be auto or fixed.';
    patch.mode = body.mode;
  }
  if (body.failMode !== undefined) {
    if (body.failMode !== 'open' && body.failMode !== 'closed') return 'failMode must be open or closed.';
    patch.failMode = body.failMode;
  }
  if (body.actions !== undefined) {
    const actions = perCategory(body.actions, (v) => ACTIONS.includes(v));
    if (!actions) return `actions: for each of ${CATEGORIES.join(', ')}, one of ${ACTIONS.join(', ')}.`;
    patch.actions = actions;
  }
  if (body.thresholds !== undefined) {
    const thresholds = perCategory(body.thresholds, (v) => typeof v === 'number' && v >= 0.5 && v <= 0.99);
    if (!thresholds) return `thresholds: for each of ${CATEGORIES.join(', ')}, a number from 0.5 to 0.99.`;
    patch.thresholds = thresholds;
  }
  if (body.sources !== undefined) {
    const s = body.sources;
    if (!Array.isArray(s) || s.some((v) => v !== 'camera' && v !== 'screen') || new Set(s).size !== s.length) return 'sources: a list of camera and screen.';
    patch.sources = s;
  }
  if (Object.keys(patch).length === 0) return 'Nothing to change.';
  return patch;
}

function perCategory(v, ok) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const entries = Object.entries(v);
  if (entries.length === 0) return null;
  for (const [k, value] of entries) if (!CATEGORIES.includes(k) || !ok(value)) return null;
  return Object.fromEntries(entries);
}

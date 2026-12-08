// Checks of what the browser sends, without any I/O, so that they can be
// tested. The console passes on only what these allow.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { isValidIdentity, isValidRegion, isValidRoom } from '@purpleume/server';
import type { ModerationAction, ModerationCategory, ModerationSettingsPatch } from '@purpleume/server';

import { ACTIONS, CATEGORIES, filterIncidents } from './categories';

export { ACTIONS, CATEGORIES, filterIncidents };

// ---- The admin session ----

/** The admin stays signed in this long. */
export const SESSION_SECONDS = 8 * 3600;

/** The cookie value: an expiry time and an HMAC of it, keyed with the passcode. */
export function sessionValue(passcode: string, expires: number): string {
  return `${expires}.${mac(passcode, expires)}`;
}

/**
 * True when the cookie value was made with this passcode and has not
 * expired. Changing ADMIN_PASSCODE signs everyone out.
 */
export function validSession(passcode: string, value: string | undefined, nowSeconds: number): boolean {
  const m = value?.match(/^(\d{1,12})\.([\w-]{43})$/);
  if (!m || Number(m[1]) <= nowSeconds) return false;
  return same(m[2], mac(passcode, Number(m[1])));
}

/** Compares digests, so that the time taken says nothing about the values. */
export function same(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

function mac(passcode: string, expires: number): string {
  return createHmac('sha256', passcode).update(`moderation-admin.${expires}`).digest('base64url');
}

// ---- Names ----

// The server SDK's own checks: what purpleUMe accepts as a room name, an
// identity and a region id. Anything else is refused before a request.
export const isRoomName = isValidRoom;
export const isIdentity = isValidIdentity;

/** A region from the query: undefined for the project's default, null when invalid. */
export function regionParam(v: string | null): string | undefined | null {
  if (!v) return undefined;
  return isValidRegion(v) ? v : null;
}

// ---- Incidents ----


export type IncidentQuery = { room?: string; since?: string; cursor?: string; region?: string; limit: number };

/**
 * The query of GET /api/incidents, for `moderation.listIncidents`. The REST
 * API filters by room, time and region; category and action are filtered on
 * the page (`filterIncidents` in categories.ts).
 */
export function incidentQuery(params: URLSearchParams): IncidentQuery | string {
  const q: IncidentQuery = { limit: 50 };
  const room = params.get('room');
  if (room) {
    if (!isRoomName(room)) return 'That is not a room name.';
    q.room = room;
  }
  const since = params.get('since');
  if (since) {
    const t = Date.parse(since);
    if (Number.isNaN(t)) return 'That is not a time.';
    q.since = new Date(t).toISOString();
  }
  const cursor = params.get('cursor');
  if (cursor) {
    if (cursor.length > 512) return 'That is not a cursor.';
    q.cursor = cursor;
  }
  const region = regionParam(params.get('region'));
  if (region === null) return 'That is not a region.';
  if (region) q.region = region;
  return q;
}


// ---- Settings ----

const BOOLEANS = ['enabled', 'allowTokenOverride', 'allowRemoteProcessing', 'allowExternalProcessing'] as const;

/**
 * Turns what the settings form sent into a PATCH for
 * `moderation.updateSettings`: only known fields with valid values. An
 * error message for anything else, so that nothing half-checked is sent.
 *
 * `allowDistillation` is left out on purpose: it is not offered on customer
 * traffic yet (see the moderation docs), so the console only shows it.
 */
export function settingsPatch(body: unknown): ModerationSettingsPatch | string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Send a JSON object.';
  const b = body as Record<string, unknown>;
  const patch: ModerationSettingsPatch = {};
  for (const key of Object.keys(b)) {
    if (![...BOOLEANS, 'mode', 'actions', 'thresholds', 'sources', 'failMode'].includes(key)) return `Unknown setting: ${key}.`;
  }
  for (const key of BOOLEANS) {
    if (b[key] === undefined) continue;
    if (typeof b[key] !== 'boolean') return `${key} must be true or false.`;
    patch[key] = b[key];
  }
  if (b.mode !== undefined) {
    if (b.mode !== 'auto' && b.mode !== 'fixed') return 'mode must be auto or fixed.';
    patch.mode = b.mode;
  }
  if (b.failMode !== undefined) {
    if (b.failMode !== 'open' && b.failMode !== 'closed') return 'failMode must be open or closed.';
    patch.failMode = b.failMode;
  }
  if (b.actions !== undefined) {
    const actions = perCategory(b.actions, (v) => (ACTIONS as readonly unknown[]).includes(v));
    if (!actions) return `actions: for each of ${CATEGORIES.join(', ')}, one of ${ACTIONS.join(', ')}.`;
    patch.actions = actions as Partial<Record<ModerationCategory, ModerationAction>>;
  }
  if (b.thresholds !== undefined) {
    const thresholds = perCategory(b.thresholds, (v) => typeof v === 'number' && v >= 0.5 && v <= 0.99);
    if (!thresholds) return `thresholds: for each of ${CATEGORIES.join(', ')}, a number from 0.5 to 0.99.`;
    patch.thresholds = thresholds as Partial<Record<ModerationCategory, number>>;
  }
  if (b.sources !== undefined) {
    const s = b.sources;
    if (!Array.isArray(s) || s.some((v) => v !== 'camera' && v !== 'screen') || new Set(s).size !== s.length) return 'sources: a list of camera and screen.';
    patch.sources = s as Array<'camera' | 'screen'>;
  }
  if (Object.keys(patch).length === 0) return 'Nothing to change.';
  return patch;
}

function perCategory(v: unknown, ok: (value: unknown) => boolean): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const entries = Object.entries(v);
  if (entries.length === 0) return null;
  for (const [k, value] of entries) if (!(CATEGORIES as readonly string[]).includes(k) || !ok(value)) return null;
  return Object.fromEntries(entries);
}

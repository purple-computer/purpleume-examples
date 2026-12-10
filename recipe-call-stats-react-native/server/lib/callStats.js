// POST /api/call-stats: one compact record per call, sent by the app when it
// leaves. This is where a call-quality dashboard gets its rows.
//
// Request:  Authorization: Bearer <CALL_PASSCODE>
//           {"room": "...", "seat": "...", "record": { ...the summary of src/stats.ts... }}
// Answer:   204, nothing in the body.
//
// The seat (from /api/token) says who sent it: only someone who was given a
// token for that room can file a record for it.
import { bearer, identityOf, json, ROOM_RE, same } from './token.js';

const PATHS = ['udp', 'tcp', 'relay'];

/** A finite number from `v` between `min` and `max`, or null. */
function num(v, min, max) {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null;
}

/** The record with only the fields and ranges this server keeps, or null. */
export function cleanRecord(r) {
  if (!r || typeof r !== 'object') return null;
  const durationS = num(r.durationS, 0, 24 * 3600);
  const samples = num(r.samples, 0, 100_000);
  if (durationS === null || samples === null) return null;
  const path = {};
  for (const p of PATHS) path[p] = num(r.path?.[p], 0, 100_000) ?? 0;
  return {
    durationS: Math.round(durationS),
    samples: Math.round(samples),
    rttMs: { avg: num(r.rttMs?.avg, 0, 60_000), max: num(r.rttMs?.max, 0, 60_000) },
    loss: { avg: num(r.loss?.avg, 0, 1), max: num(r.loss?.max, 0, 1) },
    kbpsUp: { avg: num(r.kbpsUp?.avg, 0, 1_000_000) },
    kbpsDown: { avg: num(r.kbpsDown?.avg, 0, 1_000_000) },
    path,
  };
}

export async function handleCallStats(request, env = process.env, store = (row) => console.log(JSON.stringify(row))) {
  if (request.method !== 'POST') return json({ error: 'use POST' }, 405);
  const secret = env.PURPLEUME_API_SECRET;
  const passcode = env.CALL_PASSCODE;
  if (!secret || !passcode || passcode.length < 12) return json({ error: 'the token server is not set up' }, 500);
  const given = bearer(request);
  if (!given || !same(given, passcode)) return json({ error: 'wrong passcode' }, 401);

  const body = await request.json().catch(() => null);
  const room = typeof body?.room === 'string' ? body.room : '';
  if (!ROOM_RE.test(room)) return json({ error: 'room is required' }, 400);
  const identity = identityOf(secret, room, body.seat);
  if (!identity) return json({ error: 'that seat is not for this room' }, 403);
  const record = cleanRecord(body.record);
  if (!record) return json({ error: 'record: durationS and samples are required' }, 400);

  // One row per call. Store it in your database or analytics instead.
  await store({ event: 'call_stats', room, identity, at: new Date().toISOString(), ...record });
  return new Response(null, { status: 204 });
}

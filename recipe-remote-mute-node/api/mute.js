// POST /api/mute {"room", "seat", "identity" | "all": true, "muted"}: the
// teacher mutes (or lets speak again) one student's microphone, or every
// student's.
//
// A mute from the server holds for that identity and the microphone until the
// room closes: publishing the microphone again or rejoining starts muted, and
// the student cannot unmute it. Only this route can lift it, with muted: false.
import { ApiError, ConnectionError, isValidIdentity } from '@purpleume/server';

import { allow, clientIp, ConfigError, json, readJson } from '../lib/http.js';
import { purpleume } from '../lib/purpleume.js';
import { identityOf, isTeacher } from '../lib/seat.js';
import { ROOM_RE } from './token.js';

const MIC = { sources: ['microphone'] };

export async function POST(request) {
  if (!allow(`mute:${clientIp(request)}`, 30, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
  const body = await readJson(request);
  const room = typeof body?.room === 'string' ? body.room : '';
  const all = body?.all === true;
  const identity = body?.identity;
  if (!ROOM_RE.test(room) || typeof body.muted !== 'boolean' || (!all && !isValidIdentity(identity))) {
    return json({ error: 'room, muted and identity (or all) are required' }, 400);
  }
  const muted = body.muted;

  // purpleume:excerpt start
  try {
    const teacher = identityOf(room, body.seat);
    if (!isTeacher(teacher)) return json({ error: 'only a teacher of this room can mute people' }, 403);

    if (!all) {
      if (isTeacher(identity)) return json({ error: 'teachers are not muted from here' }, 400);
      await purpleume().participants.mute(room, identity, { muted, ...MIC });
      log(room, teacher, muted, [identity]);
      return new Response(null, { status: 204 });
    }

    // Everyone but the teachers. One REST call per participant, in parallel,
    // so that one failure does not stop the rest.
    const students = [];
    for await (const p of purpleume().participants.listAll(room)) {
      if (!isTeacher(p.identity)) students.push(p.identity);
    }
    const results = await Promise.allSettled(students.map((id) => purpleume().participants.mute(room, id, { muted, ...MIC })));
    const done = students.filter((_, i) => results[i].status === 'fulfilled');
    for (const r of results) if (r.status === 'rejected') console.warn('mute failed:', r.reason?.code ?? r.reason);
    log(room, teacher, muted, done);
    return json({ muted, done: done.length, failed: students.length - done.length });
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    if (err instanceof ApiError && err.code === 'not_found') return json({ error: 'not in the room' }, 404);
    if (err instanceof ApiError) return json({ error: err.code, requestId: err.requestId }, err.status >= 500 ? 502 : err.status);
    if (err instanceof ConnectionError) return json({ error: 'purpleUMe could not be reached' }, 502);
    throw err;
  }
  // purpleume:excerpt end
}

// Who muted whom, where and when. Keep this in your database.
function log(room, by, muted, identities) {
  console.log(JSON.stringify({ event: muted ? 'microphone_muted' : 'microphone_allowed', room, identities, by, at: new Date().toISOString() }));
}

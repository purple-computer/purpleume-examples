// POST /api/start {"exam", "seat"}: the candidate asks to start; the answer
// is the questions, only when purpleUMe shows the candidate's camera,
// microphone and screen published and not muted.
//
// The page checks this too, but a page can be changed. This function asks
// the REST API what the room really has, so the questions do not open for a
// candidate who is not being watched.
import { examOf, identityOf, isProctor, json, allow, clientIp } from './_lib.js';
import { rest } from './_rest.js';

export const REQUIRED = ['camera', 'microphone', 'screen'];

// Stands in for your question bank: load the attempt's questions instead.
export const QUESTIONS = [
  { id: 'q1', text: 'Which HTTP status code means "Too Many Requests"?', choices: ['403', '409', '429', '503'] },
  { id: 'q2', text: 'Which header carries a bearer token?', choices: ['Cookie', 'Authorization', 'Accept', 'Origin'] },
  { id: 'q3', text: 'Which of these is a valid JSON value?', choices: ["'text'", 'undefined', 'null', 'NaN'] },
];

/** The sources of REQUIRED that the participant does not publish unmuted. */
export function missingTracks(participant) {
  const live = new Set((participant?.tracks ?? []).filter((t) => !t.muted).map((t) => t.source));
  return REQUIRED.filter((s) => !live.has(s));
}

/** The participant with this identity in the room, or null. */
async function find(room, identity) {
  for await (const p of rest().participants.listAll(room)) if (p.identity === identity) return p;
  return null;
}

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  if (!process.env.PURPLEUME_API_SECRET) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);

  const body = await request.json().catch(() => null);
  const { exam, error } = examOf(body);
  if (error) return json({ error }, 400);
  const me = identityOf(exam, body?.seat);
  if (!me || isProctor(me)) return json({ error: 'seat: not a candidate of this exam' }, 403);

  let participant;
  try {
    participant = await find(exam, me);
  } catch (err) {
    if (err?.code === 'not_found') participant = null; // the room is not open
    else throw err;
  }
  const missing = participant ? missingTracks(participant) : REQUIRED;
  if (missing.length) return json({ error: `not shared yet: ${missing.join(', ')}`, missing }, 409);

  // Record the start of the attempt in your database here.
  console.log(`[attempt] ${me} started ${exam}`);
  return json({ questions: QUESTIONS });
}

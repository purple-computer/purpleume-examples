// GET /api/attendance: who joined and left, from the webhooks. Presenters only.
import { kv, respond, room } from '#lib/server/context.ts';
import { attendance } from '#lib/server/attendance.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
  respond(event, async (session) => {
    if (session.role !== 'presenter') return { status: 403, body: { error: 'presenters only' } };
    return { status: 200, body: { ...(await attendance(kv(), room())) } };
  });

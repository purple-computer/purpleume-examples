// The questions on stage.
import { bodyOf, kv, respond, rest, room } from '#lib/server/context.ts';
import { approve, stage } from '#lib/server/webinar.ts';
import type { RequestHandler } from './$types';

// GET: the questions on stage, for a page that joins late.
export const GET: RequestHandler = (event) => respond(event, async () => ({ status: 200, body: { questions: await stage(kv(), room()) } }));

// POST {"key", "text", "asker"}: a presenter approves a question, and the
// server sends it to everyone on the topic "stage".
export const POST: RequestHandler = (event) => respond(event, async (session) => approve(kv(), rest(), room(), session, await bodyOf(event.request)));

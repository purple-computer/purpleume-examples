// POST /api/vote {"key"}: one upvote per identity for a question on stage.
import { bodyOf, kv, respond, rest, room } from '#lib/server/context.ts';
import { vote } from '#lib/server/webinar.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) => respond(event, async (session) => vote(kv(), rest(), room(), session, await bodyOf(event.request)));

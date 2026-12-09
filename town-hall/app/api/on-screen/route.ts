import { ApiError } from '@purpleume/server';

import { body, cleanName, handle, json } from '@/lib/http';
import { rest } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';
import { cleanQuestion, ROOM, type Member, type OnScreen } from '@/lib/town-hall';

// POST /api/on-screen { question, asker } puts a question on everyone's
// screen; { question: null } takes it down. Hosts only.
export async function POST(request: Request) {
  return handle(async () => {
    const member = sessionOf<Member>(request);
    if (member?.role !== 'host') return json({ error: 'hosts only' }, 403);
    const input = await body(request);
    let shown: OnScreen = { question: null };
    if (input.question !== null) {
      const question = cleanQuestion(input.question);
      if (!question) return json({ error: 'no question' }, 400);
      shown = { question, asker: cleanName(input.asker) || 'Someone' };
    }
    // purpleume:excerpt start
    try {
      // Sent by the server: it arrives without `from`, and the pages show
      // only such messages on this topic, so an employee cannot put their own
      // text on everyone's screen.
      await rest().rooms.sendMessage(ROOM, { topic: 'on-screen', payload: JSON.stringify(shown) });
    } catch (err) {
      // not_found: nobody is in the room right now.
      if (err instanceof ApiError && err.code === 'not_found') return json({ error: 'the town hall has not started' }, 409);
      throw err;
    }
    return json(shown);
    // purpleume:excerpt end
  });
}

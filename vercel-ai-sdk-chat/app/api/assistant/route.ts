import { answerInRoom, chatModel } from '@/lib/assistant';
import { MAX_CONTEXT, MAX_LINE, type ChatLine } from '@/lib/chat';
import { handle, json } from '@/lib/http';
import { counter } from '@/lib/limits';
import { rest } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';
import { roomName, type Session } from '@/lib/team';

// Seconds Vercel lets this route run: the model's answer and the message to
// the room have to fit in it.
export const maxDuration = 30;

/** Questions per person per minute, and per room per ten minutes: every question is a model call you pay for. */
export const PER_PERSON = 5;
export const PER_ROOM = 30;

// POST /api/assistant {"id", "question", "context"}: asks the assistant. The
// answer streams back to the asker as plain text, and goes to everyone in the
// room as a message from the server.
export async function POST(request: Request) {
  return handle(async () => {
    const session = sessionOf<Session>(request);
    if (!session) return json({ error: 'join first' }, 401);

    const body = (await request.json().catch(() => null)) as { id?: unknown; question?: unknown; context?: unknown } | null;
    const id = typeof body?.id === 'string' && /^[\w-]{1,40}$/.test(body.id) ? body.id : '';
    const question = typeof body?.question === 'string' ? body.question.trim().slice(0, MAX_LINE) : '';
    if (!id || !question) return json({ error: 'id and question are required' }, 400);

    const room = roomName();
    const limits = counter();
    if (!(await limits.hit(`ask:person:${session.id}`, PER_PERSON, 60)) || !(await limits.hit(`ask:room:${room}`, PER_ROOM, 600))) {
      return json({ error: 'The assistant has had many questions; wait a little.' }, 429);
    }

    return new Response(
      answerInRoom({ model: chatModel(), rooms: rest().rooms, room, id, askedBy: session.name, question, context: contextOf(body?.context) }),
      { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } },
    );
  });
}

/** The context from the asker's page, checked and shortened: it is only text for the model. */
function contextOf(value: unknown): ChatLine[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((l): l is ChatLine => typeof l?.name === 'string' && typeof l?.text === 'string')
    .slice(-MAX_CONTEXT)
    .map((l) => ({ name: l.name.slice(0, 40), text: l.text.slice(0, MAX_LINE) }));
}

import { householdById } from '@/lib/guests';
import { entries, saveEntry, tooManyEntries } from '@/lib/guestbook';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { notFound, rest } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';
import { MAX_ENTRY, type Entry } from '@/lib/shared';
import { roomName, type Session } from '@/lib/wedding';

// GET /api/guestbook: every entry so far, for a page that opens late.
export async function GET(request: Request) {
  return handle(async () => {
    if (!sessionOf<Session>(request)) return json({ error: 'open your invitation first' }, 401);
    return json({ entries: await entries(kv(), roomName()) });
  });
}

// POST /api/guestbook {"text"}: a guest writes in the guest book. The server
// keeps the entry for the couple, then sends it to everyone watching on the
// topic "guestbook". Messages from the server carry no `from`, which is how
// pages tell them from anything else.
export async function POST(request: Request) {
  return handle(async () => {
    const session = sessionOf<Session>(request);
    if (session?.kind !== 'guest') return json({ error: 'open your invitation first' }, 401);
    const household = householdById(session.household);
    if (!household) return json({ error: 'this invitation is no longer on the guest list' }, 403);

    const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text) return json({ error: 'write a message first' }, 400);
    if (text.length > MAX_ENTRY) return json({ error: `at most ${MAX_ENTRY} characters` }, 400);
    if (await tooManyEntries(kv(), session.id)) return json({ error: 'thank you! wait a few minutes before writing again' }, 429);

    const entry: Entry = { id: crypto.randomUUID(), household: household.name, names: session.names, text, at: Date.now() };
    await saveEntry(kv(), roomName(), entry);
    try {
      await rest().rooms.sendMessage(roomName(), { topic: 'guestbook', payload: JSON.stringify(entry) });
    } catch (err) {
      // not_found: the room is not open. The entry is kept for GET.
      if (!notFound(err)) throw err;
    }
    return json({ entry });
  });
}

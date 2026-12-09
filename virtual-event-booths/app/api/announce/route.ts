import { BOOTHS, MAX_ANNOUNCEMENT, type Announcement } from '@/lib/program';
import { boothRoom, stageRoom, type Session } from '@/lib/event';
import { handle, json } from '@/lib/http';
import { notFound, openRooms, rest } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';

// POST /api/announce {"text"}: a speaker tells everyone at the event, on the
// stage and in every booth, for example "Next talk in 5 minutes". Sent from
// the server, so it arrives without `from`; pages trust "announce" only then.
export async function POST(request: Request) {
  return handle(async () => {
    const session = sessionOf<Session>(request);
    if (!session) return json({ error: 'join first' }, 401);
    if (session.role !== 'speaker') return json({ error: 'only speakers make announcements' }, 403);
    const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
    const text = typeof body?.text === 'string' ? body.text.trim().slice(0, MAX_ANNOUNCEMENT) : '';
    if (!text) return json({ error: 'send {"text"}' }, 400);

    const payload = JSON.stringify({ text, at: Date.now() } satisfies Announcement);
    // Only rooms that are open: sending to a room nobody is in fails with not_found.
    const open = await openRooms();
    const rooms = [stageRoom(), ...BOOTHS.map((b) => boothRoom(b.id))].filter((r) => open.has(r));
    const sent: string[] = [];
    for (const room of rooms) {
      try {
        await rest().rooms.sendMessage(room, { topic: 'announce', payload });
        sent.push(room);
      } catch (err) {
        // The last person left between the list and the send.
        if (!notFound(err)) throw err;
      }
    }
    return json({ sent });
  });
}

import { body, cleanName, handle, json } from '@/lib/http';
import { roomOf } from '@/lib/meetings';
import { cookieHeader } from '@/lib/session';

export type Attendee = { meeting: string; identity: string; name: string };

// POST /api/meetings/<id>/join { name }: anyone with the link enters a name.
// The server makes the identity and keeps it, with the meeting, in a signed
// cookie: the same person after a reload, and nobody can pick someone else's.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const meeting = (await params).id;
    if (!roomOf(meeting)) return json({ error: 'no such meeting' }, 404);
    const name = cleanName((await body(request)).name);
    if (!name) return json({ error: 'enter your name' }, 400);
    const attendee: Attendee = { meeting, identity: `u-${crypto.randomUUID()}`, name };
    return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(attendee) } });
  });
}

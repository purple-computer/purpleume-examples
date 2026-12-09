import { body, cleanName, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { isHost } from '@/lib/people';
import { addMember, listMembers } from '@/lib/salon';

// GET /api/host/members: the members with their links.
export async function GET(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'hosts only' }, 401);
    return json({ members: (await listMembers(kv())).map((m) => ({ id: m.id, name: m.name, active: m.active, path: `/m/${m.code}` })) });
  });
}

// POST /api/host/members { name }: a new member and their sign-in link. Your
// app makes members from its payments instead (see the README).
export async function POST(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'hosts only' }, 401);
    const name = cleanName((await body(request)).name);
    if (!name) return json({ error: 'enter a name' }, 400);
    const m = await addMember(kv(), name, Date.now());
    return json({ id: m.id, path: `/m/${m.code}` }, 201);
  });
}

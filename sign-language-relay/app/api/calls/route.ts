import { body, cleanName, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { isHost } from '@/lib/people';
import { createCall, ROLES, type Role } from '@/lib/calls';

// POST /api/calls { deaf, hearing, interpreter }: a call with a link per role.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'coordinators only' }, 401);
    const b = await body(request);
    const names = Object.fromEntries(ROLES.map((r) => [r, cleanName(b[r])])) as Record<Role, string>;
    if (ROLES.some((r) => !names[r])) return json({ error: 'enter the three names' }, 400);
    const call = await createCall(kv(), names, Date.now());
    return json({ id: call.id, links: Object.fromEntries(ROLES.map((r) => [r, `/c/${call.codes[r]}`])) }, 201);
  });
}

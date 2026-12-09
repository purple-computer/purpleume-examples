import { handle, json } from '@/lib/http';
import { cookieHeader, sessionOf } from '@/lib/session';
import type { User } from '@/lib/users';

// POST /api/join {"name"}: the demo sign-in. The id stays with the browser,
// so a ban follows the person whatever name they type next.
export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
    if (!name) return json({ error: 'enter your name' }, 400);
    const old = sessionOf<User>(request);
    const user: User = { ...old, id: old?.id ?? crypto.randomUUID().slice(0, 13), name };
    return json({ name }, 200, { 'set-cookie': cookieHeader(user) });
  });
}

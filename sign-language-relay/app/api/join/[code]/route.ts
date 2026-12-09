import { identityOf, joinOf } from '@/lib/calls';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';

// GET /api/join/<code>: the role of this link, and who the interpreter is.
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const join = await joinOf(kv(), (await params).code);
    if (!join || join.call.endedAt) return json({ error: 'this link is not valid' }, 404);
    return json({ role: join.role, name: join.call.names[join.role], interpreter: identityOf('interpreter', join.call.id) });
  });
}

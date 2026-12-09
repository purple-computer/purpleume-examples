import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { blocked, listCases } from '@/lib/reports';
import { sessionOf } from '@/lib/session';
import type { User } from '@/lib/users';

// GET /api/cases: reports grouped by the reported person, with their earlier
// decisions and whether they are blocked now. Staff only.
export async function GET(request: Request) {
  return handle(async () => {
    if (!sessionOf<User>(request)?.staff) return json({ error: 'staff only' }, 403);
    const cases = await listCases(kv());
    const withBlocks = await Promise.all(cases.map(async (c) => ({ ...c, blockedUntil: (await blocked(kv(), c.identity))?.until ?? null })));
    return json({ cases: withBlocks });
  });
}

import { regionParam } from '@/lib/rules';
import { adminOnly, json, purpleume } from '@/lib/server';

// GET /api/rooms?region=&cursor=: one page of the rooms that are open now.
export async function GET(request: Request) {
  return adminOnly(async () => {
    const params = new URL(request.url).searchParams;
    const region = regionParam(params.get('region'));
    if (region === null) return json({ error: 'That is not a region.' }, 400);
    const cursor = params.get('cursor') ?? undefined;
    return json(await purpleume().rooms.list({ region, cursor, limit: 100 }));
  });
}

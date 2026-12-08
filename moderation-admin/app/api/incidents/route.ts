import { incidentQuery } from '@/lib/rules';
import { adminOnly, json, purpleume } from '@/lib/server';

// GET /api/incidents?room=&since=&region=&cursor=: one page of moderation
// incidents, newest first, from GET /v1/moderation/incidents. Metadata only:
// purpleUMe keeps no frames, so there is no picture to show.
export async function GET(request: Request) {
  return adminOnly(async () => {
    const q = incidentQuery(new URL(request.url).searchParams);
    if (typeof q === 'string') return json({ error: q }, 400);
    const page = await purpleume().moderation.listIncidents(q);
    return json(page);
  });
}

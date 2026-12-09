import { viewerId, viewerToken } from '@/lib/ama';
import { handle, json } from '@/lib/http';

// POST /api/token: a watch-only token for the viewer's page.
export async function POST(request: Request) {
  return handle(async () => {
    const id = viewerId(request);
    if (!id) return json({ error: 'open the page first' }, 401);
    return json({ token: viewerToken(id) });
  });
}

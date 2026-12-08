import { joinDecision } from '@/lib/billing';
import { handle, json, limited, mint, readingFor } from '@/lib/server';

// POST /api/readings/<id>/token?as=client|reader: a token for the reading's
// room. Only once Stripe holds the payment, and never after the reading
// ended. The page also asks again (getToken) when it has to reconnect.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const slow = await limited(request, null, 'token', 30, 60);
    if (slow) return slow;
    const found = await readingFor((await params).id, new URL(request.url).searchParams.get('as'));
    if (!found) return json({ error: 'no such reading' }, 404);
    const decision = joinDecision(found.reading);
    if (decision !== 'ok') return json({ error: decision }, decision === 'ended' ? 409 : 403);
    return json({ token: mint(found.reading, found.role) });
  });
}

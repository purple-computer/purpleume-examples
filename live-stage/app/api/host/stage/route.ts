import { handle, isHost, json, limited, store } from '@/lib/server';

// POST /api/host/stage: raised hands and the guests on stage. The host's page
// asks every 2 seconds. Signed-in host only.
export async function POST(request: Request) {
  return handle(async () => {
    if (!(await isHost())) return json({ error: 'sign in as the host' }, 401);
    const slow = await limited(request, 'host', 'host-stage', 120, 60);
    if (slow) return slow;

    const { hands, stage } = await store().list();
    // Only what the host's page shows.
    const show = ({ id, name, stageIdentity }: { id: string; name: string; stageIdentity: string }) => ({ id, name, identity: stageIdentity || undefined });
    return json({ hands: hands.map(show), stage: stage.map(show) });
  });
}

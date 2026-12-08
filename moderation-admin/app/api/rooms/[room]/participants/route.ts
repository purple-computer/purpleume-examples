import { isRoomName, regionParam } from '@/lib/rules';
import { adminOnly, json, purpleume } from '@/lib/server';

// GET /api/rooms/<room>/participants?region=: who is in the room now, with
// the moderation state of each track.
export async function GET(request: Request, { params }: { params: Promise<{ room: string }> }) {
  return adminOnly(async () => {
    const { room } = await params;
    const region = regionParam(new URL(request.url).searchParams.get('region'));
    if (!isRoomName(room) || region === null) return json({ error: 'not found' }, 404);
    const participants = [];
    for await (const p of purpleume().participants.listAll(room, { region })) participants.push(p);
    return json({ data: participants });
  });
}

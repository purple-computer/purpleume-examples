import { isRoomName, regionParam } from '@/lib/rules';
import { adminOnly, audit, json, purpleume } from '@/lib/server';

// DELETE /api/rooms/<room>?region=: closes the room. Everyone in it is
// disconnected; people can open it again by joining with a valid token.
export async function DELETE(request: Request, { params }: { params: Promise<{ room: string }> }) {
  return adminOnly(async () => {
    const { room } = await params;
    const region = regionParam(new URL(request.url).searchParams.get('region'));
    if (!isRoomName(room) || region === null) return json({ error: 'not found' }, 404);
    await purpleume().rooms.close(room, { region });
    audit('close_room', { room, region: region ?? null });
    return new Response(null, { status: 204 });
  });
}

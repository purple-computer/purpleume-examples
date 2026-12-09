import { isIdentity, isRoomName, regionParam } from '@/lib/rules';
import { adminOnly, audit, json, purpleume } from '@/lib/server';

// purpleume:excerpt start
// DELETE /api/rooms/<room>/participants/<identity>?ban=1&region=: takes the
// participant out of the room. With ban=1 purpleUMe also keeps the identity
// out of this room until the tokens it holds expire; keeping someone out of
// your service for longer is up to your token server (see the README).
export async function DELETE(request: Request, { params }: { params: Promise<{ room: string; identity: string }> }) {
  return adminOnly(async () => {
    const { room, identity } = await params;
    const query = new URL(request.url).searchParams;
    const region = regionParam(query.get('region'));
    if (!isRoomName(room) || !isIdentity(identity) || region === null) return json({ error: 'not found' }, 404);
    const ban = query.get('ban') === '1';
    await purpleume().participants.remove(room, identity, { ban, region });
    audit(ban ? 'ban' : 'remove', { room, identity, region: region ?? null });
    return new Response(null, { status: 204 });
  });
}
// purpleume:excerpt end

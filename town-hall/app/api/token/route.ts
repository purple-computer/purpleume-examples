import { handle, json } from '@/lib/http';
import { accessToken } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';
import { ROOM, type Member } from '@/lib/town-hall';

export const TTL = 600;

// POST /api/token: the role in the signed cookie decides the grants.
export async function POST(request: Request) {
  return handle(async () => {
    const member = sessionOf<Member>(request);
    if (!member) return json({ error: 'sign in first' }, 401);
    const token = accessToken().mint({
      room: ROOM,
      identity: member.identity,
      name: member.name,
      metadata: JSON.stringify({ role: member.role }),
      ttl: TTL,
      grants:
        member.role === 'host'
          ? // On stage: camera, microphone and slides.
            { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true }
          : // Watches and sends questions; purpleUMe refuses anything it publishes.
            { publish: false, subscribe: true, sources: [], message: true },
    });
    return json({ token, role: member.role });
  });
}

import { handle, json } from '@/lib/http';
import { hasAccess } from '@/lib/members';
import { liveRoom } from '@/lib/people';
import { accessToken } from '@/lib/purpleume';
import { currentMember } from '@/lib/server';

// Short, so that the SDK comes back here when it reconnects after the token
// has expired; a member whose subscription ended meanwhile gets a 403.
const TTL = 300;

// POST /api/token: a member's token for the live room, with grants for their plan.
export async function POST(request: Request) {
  return handle(async () => {
    // purpleume:excerpt start
    const member = await currentMember(request);
    if (!member) return json({ error: 'sign in first' }, 401);
    // The subscription as the Stripe webhooks last reported it: active or
    // trialing opens the room, anything else does not.
    if (!hasAccess(member)) return json({ error: 'a subscription is needed to join' }, 403);

    const speaker = member.plan === 'speaker';
    const token = accessToken().mint({
      room: liveRoom(),
      identity: member.id, // from the signed cookie, never from the browser
      name: member.email.split('@')[0],
      ttl: TTL,
      // The member plan watches; the speaker plan may also use the camera and
      // microphone. Both may send messages, for raised hands.
      grants: speaker
        ? { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true }
        : { publish: false, subscribe: true, message: true },
    });
    return json({ token, plan: member.plan });
    // purpleume:excerpt end
  });
}

import { identityOf, joinOf, roomOf } from '@/lib/calls';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { accessToken } from '@/lib/purpleume';

// POST /api/join/<code>: the token for the role this link names.
export async function POST(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const join = await joinOf(kv(), (await params).code);
    if (!join || join.call.endedAt) return json({ error: 'this link is not valid' }, 404);
    const { call, role } = join;
    const interpreter = role === 'interpreter';

    const token = accessToken().mint({
      room: roomOf(call.id),
      // The pages pin the participant whose identity is interpreter-<call>:
      // the role comes from the server, not from the page.
      identity: identityOf(role, call.id),
      name: interpreter ? `${call.names.interpreter} (interpreter)` : call.names[role],
      metadata: JSON.stringify({ role }),
      ttl: 600,
      // The room's maximum resolution is the same in every token of a room
      // (the first to join fixes it). 720p works on every plan.
      maxResolution: '720p',
      // The callers may share a screen; the interpreter signs on camera.
      grants: { publish: true, subscribe: true, sources: interpreter ? ['camera', 'microphone'] : ['camera', 'microphone', 'screen'], message: true },
    });
    return json({ token });
  });
}

import { ApiError } from '@purpleume/server';

import { body, currentSession, handle, json, limited, purpleume, sessionId, store } from '@/lib/server';

// POST /api/speak { identity, allowed }: the teacher lets a student speak, or
// stops them.
//
// A token's grants are fixed for the session it opens: there is no call that
// changes them while the student is connected. So the server records the
// decision, and tells the student's page with a message; the page then joins
// again with a new token, which carries the new grants.
export async function POST(request: Request) {
  return handle(async () => {
    const session = await currentSession();
    if (session?.role !== 'teacher') return json({ error: 'teachers only' }, 403);
    const slow = await limited(request, await sessionId(), 'speak', 60, 60);
    if (slow) return slow;

    const input = await body(request);
    const identity: unknown = input.identity;
    const allowed = input.allowed === true;
    if (typeof identity !== 'string' || !(await store().isStudent(session.code, identity))) {
      return json({ error: 'no such student in this class' }, 404);
    }
    const info = await store().getClass(session.code);
    if (!info) return json({ error: 'the class has ended' }, 410);

    await store().setAllowed(session.code, identity, allowed);

    // Stopping does not wait for the student's page: from now on the room
    // forwards nothing this identity publishes, also from a page that does not
    // play along. Allowing again lifts that first.
    const muted = await ignoreAbsent(() =>
      purpleume().participants.mute(info.room, identity, { muted: !allowed, sources: ['camera', 'microphone'] }),
    );

    // Sent by the server, so it arrives without `from`: the student's page
    // trusts only such messages for this topic.
    const delivered = await ignoreAbsent(() =>
      purpleume().rooms.sendMessage(info.room, { topic: 'speak', payload: JSON.stringify({ allowed }), to: [identity] }),
    );
    return json({ allowed, delivered: delivered && muted });
  });
}

/** Runs a REST call; false when the student (or the room) is not there right now. */
async function ignoreAbsent(call: () => Promise<void>): Promise<boolean> {
  try {
    await call();
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.code === 'not_found') return false;
    throw err;
  }
}

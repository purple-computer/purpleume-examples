// A room: its topic and host, the visitor's role in it, and the host's form
// actions. Each host action checks that the visitor is the room's host, then
// calls purpleUMe's REST API (src/lib/server/rooms.ts).
import { fail, type RequestEvent } from '@sveltejs/kit';

import { allowed, findRoom, purpleume, store } from '#lib/server/app.ts';
import { saveName } from '#lib/server/forms.ts';
import { endRoom, invite, moveToAudience, mute, removeFromRoom } from '#lib/server/rooms.ts';
import type { AudioRoom } from '#lib/server/store.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
  const room = await findRoom(params.id);
  if (!room) return { room: null, me: null };
  const me = locals.me;
  return {
    room: { id: room.id, topic: room.topic, host: room.host, hostName: room.hostName },
    me: me ? { identity: me.identity, name: me.name, role: await store().role(room, me.identity) } : null,
  };
};

type Run = (room: AudioRoom, identity: string) => Promise<void>;

/**
 * A host action: the visitor must be the room's host, and the identity in the
 * form someone else in the room.
 */
function hostAction(run: Run, target = true) {
  return async (event: RequestEvent<{ id: string }>) => {
    const me = event.locals.me;
    if (!me) return fail(401, { error: 'choose a name first' });
    const room = await findRoom(event.params.id);
    if (!room) return fail(404, { error: 'no such room' });
    if (room.host !== me.identity) return fail(403, { error: 'only the host can do this' });
    if (!(await allowed(event, me.identity, 'host', 60, 60))) return fail(429, { error: 'too many requests, slow down' });
    const identity = (await event.request.formData()).get('identity');
    if (target) {
      if (typeof identity !== 'string' || !/^u-[0-9a-f]{32}$/.test(identity)) return fail(400, { error: 'identity is missing' });
      if (identity === room.host) return fail(400, { error: 'that is the host' });
    }
    await run(room, typeof identity === 'string' ? identity : '');
    return { done: true };
  };
}

export const actions: Actions = {
  name: saveName,
  invite: hostAction((room, identity) => invite(store(), purpleume(), room, identity)),
  mute: hostAction((room, identity) => mute(purpleume(), room, identity, true)),
  unmute: hostAction((room, identity) => mute(purpleume(), room, identity, false)),
  audience: hostAction((room, identity) => moveToAudience(store(), purpleume(), room, identity)),
  remove: hostAction((room, identity) => removeFromRoom(store(), purpleume(), room, identity)),
  // purpleUMe disconnects everyone (room_closed), and the room leaves the list.
  end: hostAction((room) => endRoom(store(), purpleume(), room), false),
};

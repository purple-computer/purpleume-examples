// The rooms list, rendered on the server, and the form actions that choose a
// name and open a room.
import { fail, redirect } from '@sveltejs/kit';

import { allowed, store } from '#lib/server/app.ts';
import { saveName } from '#lib/server/forms.ts';
import { cleanTopic } from '#lib/server/identity.ts';
import { newRoomId } from '#lib/server/store.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const s = store();
  const rooms = await Promise.all(
    (await s.listRooms()).map(async (room) => ({ id: room.id, topic: room.topic, speakers: (await s.speakers(room)).map((p) => p.name) })),
  );
  return { rooms, name: locals.me?.name ?? null };
};

export const actions: Actions = {
  name: saveName,
  // Opens a room with the visitor as its host. Only the application's record
  // is made here: the purpleUMe room starts when the host joins with a token
  // for its name.
  create: async (event) => {
    const me = event.locals.me;
    if (!me) return fail(401, { error: 'choose a name first' });
    if (!(await allowed(event, me.identity, 'create', 10, 3600))) return fail(429, { error: 'too many requests, slow down' });
    const topic = cleanTopic((await event.request.formData()).get('topic'));
    if (!topic) return fail(400, { error: 'enter a topic' });
    const room = { id: newRoomId(topic), topic, host: me.identity, hostName: me.name, createdAt: Date.now() };
    await store().createRoom(room);
    redirect(303, `/rooms/${room.id}`);
  },
};

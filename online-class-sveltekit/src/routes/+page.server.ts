// The two forms: join a class with its code, or start one as the teacher.
// Both are form actions: the server makes the identity, the class code and
// the room, keeps them behind a random session cookie, and opens /class.
import { fail, redirect } from '@sveltejs/kit';

import { currentSession, HttpAnswer, limit, settings, startSession, store, teacherPasscodeMatches } from '#lib/server/context.ts';
import { cleanName } from '#lib/server/names.ts';
import { isClassCode, newClassCode, newRoomName, newStudentIdentity, TEACHER_IDENTITY } from '#lib/server/store.ts';
import type { Actions, PageServerLoad } from './$types';

// Why the visitor is back here, from the class page.
const NOTES: Record<string, string> = {
  ended: 'The class has ended.',
  left: 'You left the class.',
  'you-ended': 'You ended the class.',
};

export const load: PageServerLoad = async ({ cookies, url }) => {
  const session = await settings(() => currentSession(cookies));
  // After a reload, go back into the class the cookie belongs to.
  if (session && (await store().getClass(session.code))) redirect(303, '/class');
  const why = url.searchParams.get('note') ?? '';
  return {
    note: NOTES[why] ?? (session ? NOTES.ended : ''),
    // A link from the teacher, /?code=K7MQ2D, fills in the code.
    code: (url.searchParams.get('code') ?? '').toUpperCase().slice(0, 6),
  };
};

export const actions: Actions = {
  // A student joins with the code and their name. The server decides the
  // identity (a random value) and looks up the room.
  join: (event) =>
    run(async () => {
      await limit(event, null, 'join', 20, 60);
      const form = await event.request.formData();
      const code = String(form.get('code') ?? '').trim().toUpperCase();
      const name = cleanName(form.get('name'));
      if (!name) throw new HttpAnswer(400, 'enter your name');
      if (!isClassCode(code) || !(await store().getClass(code))) throw new HttpAnswer(404, 'no class with this code');

      const identity = newStudentIdentity();
      await store().addStudent(code, identity);
      await startSession(event.cookies, { role: 'student', code, identity, name });
    }),

  // The teacher signs in with the passcode and starts a class. The server
  // makes the class code and the room name.
  teacher: (event) =>
    run(async () => {
      // Few tries per IP address, so the passcode cannot be guessed by trying.
      await limit(event, null, 'teacher', 10, 600);
      const form = await event.request.formData();
      if (!teacherPasscodeMatches(form.get('passcode'))) throw new HttpAnswer(401, 'wrong passcode');

      for (let attempt = 0; attempt < 5; attempt++) {
        const code = newClassCode();
        if (!(await store().createClass(code, { room: newRoomName() }))) continue;
        await startSession(event.cookies, { role: 'teacher', code, identity: TEACHER_IDENTITY });
        return;
      }
      throw new HttpAnswer(503, 'try again');
    }),
};

/** Runs a form action: a refusal goes back to the form, success opens the class. */
async function run(action: () => Promise<void>): Promise<ReturnType<typeof fail<{ error: string }>>> {
  try {
    await settings(action);
  } catch (err) {
    if (err instanceof HttpAnswer) return fail(err.status, { error: err.message });
    throw err;
  }
  redirect(303, '/class');
}

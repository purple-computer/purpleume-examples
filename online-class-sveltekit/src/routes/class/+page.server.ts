// /class: the teacher's or a student's view, by the session behind the cookie.
// The token itself comes from /api/token, in the browser.
import { redirect } from '@sveltejs/kit';

import { currentSession, settings, store } from '#lib/server/context.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ cookies }) => {
  const session = await settings(() => currentSession(cookies));
  if (!session) redirect(303, '/');
  if (!(await store().getClass(session.code))) redirect(303, '/?note=ended');
  return session.role === 'teacher' ? { role: 'teacher' as const, code: session.code } : { role: 'student' as const, code: session.code, name: session.name };
};

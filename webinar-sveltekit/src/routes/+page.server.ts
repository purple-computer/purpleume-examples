// The join form as a form action, and the visitor's role and name from the
// signed cookie. The token route reads the role from that cookie too.
import { fail, redirect } from '@sveltejs/kit';

import { ConfigError, clientIp, kv, presenterPasscode, setSession } from '#lib/server/context.ts';
import { join } from '#lib/server/webinar.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
  const s = locals.session;
  return { me: s ? { role: s.role, name: s.name } : null };
};

export const actions: Actions = {
  // With the presenter passcode the visitor presents; without one they attend.
  join: async (event) => {
    const form = await event.request.formData();
    try {
      const answer = await join(kv(), presenterPasscode(), clientIp(event), { name: form.get('name'), passcode: form.get('passcode') ?? '' });
      if (!answer.session) return fail(answer.status, { error: String(answer.body.error), name: String(form.get('name') ?? '') });
      setSession(event.cookies, answer.session);
    } catch (err) {
      if (err instanceof ConfigError) return fail(500, { error: err.message, name: '' });
      throw err;
    }
    redirect(303, '/');
  },
  // Forgets the session, to join again under another name or role.
  leave: async ({ cookies }) => {
    setSession(cookies, null);
    redirect(303, '/');
  },
};

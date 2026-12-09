// The join form: a form action that checks the host passcode and puts the
// name and the role in a signed, HttpOnly cookie. Once it answers, the page
// joins the room in the browser.
import { fail } from '@sveltejs/kit';

import { hostPasscode, store } from '#lib/server/config.ts';
import { setSession } from '#lib/server/http.ts';
import { join } from '#lib/server/show.ts';
import type { Actions } from './$types';

export const actions: Actions = {
  default: async ({ request, cookies, getClientAddress }) => {
    const form = await request.formData();
    const body = { name: form.get('name'), passcode: form.get('passcode') };
    // The address the platform reports, for the limit on wrong passcodes.
    const ip = (() => {
      try {
        return getClientAddress();
      } catch {
        return '';
      }
    })();
    const { session, status, body: result } = await join(store(), hostPasscode(), ip, body);
    if (!session || 'error' in result) return fail(status, { error: 'error' in result ? result.error : 'not joined' });
    setSession(cookies, session);
    return { role: result.role, name: result.name };
  },
};

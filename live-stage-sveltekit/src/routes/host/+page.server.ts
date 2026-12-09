// The host's page at /host. The load says whether the host's cookie is valid;
// the sign-in and sign-out are form actions. Every endpoint under /api/host
// checks the cookie again, since that check is the one that matters.
import { fail } from '@sveltejs/kit';

import { ConfigError, clientIp, isHost, signInHost, signOutHost, store } from '#lib/server/live-stage.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ cookies }) => {
  try {
    return { signedIn: isHost(cookies), problem: '' };
  } catch (err) {
    // A missing setting: say what the server said.
    if (err instanceof ConfigError) return { signedIn: false, problem: err.message };
    throw err;
  }
};

export const actions: Actions = {
  // Replace it with your own sign-in; see the README.
  signIn: async (event) => {
    // Few attempts per IP address, so the passcode cannot be guessed quickly.
    const ip = clientIp(event) || 'local';
    try {
      if (!(await store().hit(`sign-in:ip:${ip}`, 10, 600))) return fail(429, { error: 'too many attempts, wait 10 minutes' });
      if (!signInHost(event.cookies, (await event.request.formData()).get('passcode'))) return fail(401, { error: 'wrong passcode' });
    } catch (err) {
      if (err instanceof ConfigError) return fail(500, { error: err.message });
      throw err;
    }
  },
  signOut: ({ cookies }) => {
    signOutHost(cookies);
  },
};

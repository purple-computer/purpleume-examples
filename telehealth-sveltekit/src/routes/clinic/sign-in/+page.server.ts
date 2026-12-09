// The clinician's sign-in: a form action that checks one passcode, in place
// of your clinicians' accounts, and sets the signed clinician cookie.
import { randomUUID } from 'node:crypto';
import { fail, redirect } from '@sveltejs/kit';

import { passcodeMatches } from '#lib/server/session.ts';
import { ConfigError, addressOf, allow, clinicianPasscode, setClinician } from '#lib/server/telehealth.ts';
import type { Actions } from './$types';

export const actions: Actions = {
  default: async (event) => {
    // Few tries per address, so the passcode cannot be guessed by trying.
    if (!allow(addressOf(event), 'sign-in', 10, 600)) return fail(429, { error: 'too many requests, slow down' });
    const form = await event.request.formData();
    try {
      if (!passcodeMatches(clinicianPasscode(), form.get('passcode'))) return fail(403, { error: 'wrong passcode' });
      setClinician(event.cookies, { identity: `clinician-${randomUUID()}`, name: 'Clinician' });
    } catch (err) {
      if (err instanceof ConfigError) return fail(500, { error: err.message });
      throw err;
    }
    redirect(303, '/clinic');
  },
};

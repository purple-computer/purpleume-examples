// The start page: a form action that creates a meeting link. In your app this
// is a button for signed-in users; here the host passcode stands in for the
// sign-in.
import { fail } from '@sveltejs/kit';

import { apiSecret, hostPasscode } from '#lib/server/config.ts';
import { newMeetingId } from '#lib/server/meetings.ts';
import { passcodeMatches } from '#lib/server/text.ts';
import type { Actions } from './$types';

export const actions: Actions = {
  default: async ({ request }) => {
    const form = await request.formData();
    if (!passcodeMatches(hostPasscode(), form.get('passcode'))) return fail(403, { error: 'wrong passcode' });
    return { path: `/m/${newMeetingId(apiSecret())}` };
  },
};

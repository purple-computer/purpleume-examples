import { json } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';

import { addressOf, allow, sessionsOf } from '#lib/server/telehealth.ts';

// Runs for every request: puts the clinician and the patient of the signed
// cookies in event.locals, and counts the API requests and form actions of
// each address (the webhook is signed instead).
export const handle: Handle = async ({ event, resolve }) => {
  const { clinician, patient } = sessionsOf(event.cookies);
  event.locals.clinician = clinician;
  event.locals.patient = patient;
  const path = event.url.pathname;
  const counted = (path.startsWith('/api/') || event.request.method === 'POST') && !path.startsWith('/api/webhooks/');
  if (counted && !allow(addressOf(event), 'api', 120, 60)) {
    return json({ error: 'too many requests, slow down' }, { status: 429 });
  }
  return resolve(event);
};

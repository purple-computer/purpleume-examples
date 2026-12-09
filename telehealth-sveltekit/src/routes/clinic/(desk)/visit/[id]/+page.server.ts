// /clinic/visit/<id>: the clinician in the visit. End visit is a form action
// that closes the room and goes back to the clinic.
import { redirect } from '@sveltejs/kit';

import { endVisit } from '#lib/server/visits.ts';
import { requireClinician, visitDeps } from '#lib/server/telehealth.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  await event.parent(); // the layout sends a signed-out browser to the sign-in page
  requireClinician(event);
  return { id: event.params.id };
};

export const actions: Actions = {
  end: async (event) => {
    requireClinician(event);
    await endVisit(visitDeps(), event.params.id);
    redirect(303, '/clinic');
  },
};

// The clinic pages: a browser that is not signed in goes to the sign-in page.
// A layout load guards the pages, not the form actions or the API routes, so
// each of those checks the clinician again (requireClinician).
import { redirect } from '@sveltejs/kit';

import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => {
  if (!locals.clinician) redirect(303, '/clinic/sign-in');
  return {};
};

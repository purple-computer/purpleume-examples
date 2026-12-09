// /clinic: the visits, who is waiting and for how long. New visit, Admit,
// End visit and Sign out are form actions; each checks the clinician.
import { error, fail, redirect } from '@sveltejs/kit';

import { admit, createVisit, endVisit, listForClinic } from '#lib/server/visits.ts';
import { ConfigError, requireClinician, setClinician, visitDeps } from '#lib/server/telehealth.ts';
import type { Actions, PageServerLoad } from './$types';

export interface ClinicVisit {
  id: string;
  path: string;
  status: 'open' | 'waiting' | 'admitted' | 'ended';
  name?: string;
  waitingSince?: number;
  roomStartedAt?: number;
  roomFinishedAt?: number;
}

export const load: PageServerLoad = async (event) => {
  // After the layout's redirect for a signed-out browser, then the check itself.
  await event.parent();
  requireClinician(event);
  try {
    const answer = await listForClinic(visitDeps());
    return answer.body as unknown as { visits: ClinicVisit[]; now: number };
  } catch (err) {
    if (err instanceof ConfigError) error(500, err.message);
    throw err;
  }
};

/** The visit id posted by the form of one row. */
async function idOf(request: Request): Promise<string> {
  return String((await request.formData()).get('id') ?? '');
}

export const actions: Actions = {
  create: async (event) => {
    requireClinician(event);
    await createVisit(visitDeps());
  },
  admit: async (event) => {
    requireClinician(event);
    const id = await idOf(event.request);
    const answer = await admit(visitDeps(), id);
    if (answer.status !== 200) return fail(answer.status, { error: String(answer.body.error) });
    redirect(303, `/clinic/visit/${id}`);
  },
  end: async (event) => {
    requireClinician(event);
    const answer = await endVisit(visitDeps(), await idOf(event.request));
    if (answer.status !== 200) return fail(answer.status, { error: String(answer.body.error) });
  },
  signOut: async (event) => {
    setClinician(event.cookies, null);
    redirect(303, '/clinic/sign-in');
  },
};

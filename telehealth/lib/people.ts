// Who is behind the signed cookies: a clinician, or the patient of one visit.
import { sessionOf } from './session';

export const CLINICIAN_COOKIE = 'th-clinician';
export const PATIENT_COOKIE = 'th-patient';
export const CLINICIAN_IDENTITY = 'clinician';

export type Clinician = { role: 'clinician' };
export type Patient = { visit: string; identity: string; name: string };

export function clinicianOf(request: Request): Clinician | null {
  const s = sessionOf<Clinician>(request, CLINICIAN_COOKIE);
  return s?.role === 'clinician' ? s : null;
}

/** The patient cookie, when it is for this visit. */
export function patientOf(request: Request, visit: string): Patient | null {
  const p = sessionOf<Patient>(request, PATIENT_COOKIE);
  return p && p.visit === visit ? p : null;
}

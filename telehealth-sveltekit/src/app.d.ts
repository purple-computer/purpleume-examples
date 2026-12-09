import type { Clinician, Patient } from '#lib/server/session.ts';

declare global {
  namespace App {
    interface Locals {
      /** Set by hooks.server.ts from the signed cookies. */
      clinician: Clinician | null;
      patient: Patient | null;
    }
  }
}

export {};

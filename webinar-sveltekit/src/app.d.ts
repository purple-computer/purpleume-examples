import type { Session } from '#lib/server/session.ts';

declare global {
  namespace App {
    interface Locals {
      /** Set by hooks.server.ts from the signed cookie. */
      session: Session | null;
    }
  }
}

export {};

import type { Session } from '#lib/server/app.ts';

declare global {
  namespace App {
    interface Locals {
      /** Set by hooks.server.ts from the cookies; null without a name yet. */
      me: Session | null;
    }
  }
}

export {};

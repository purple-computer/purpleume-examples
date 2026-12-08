import type { User } from '#lib/server/session.ts';

declare global {
  namespace App {
    interface Locals {
      /** Set by hooks.server.ts from the session cookie. */
      user: User | null;
    }
  }
}

export {};

import { PurpleumeError } from '@purpleume/rtc';

/** A line for the page. Errors of the SDK have a `code` to branch on. */
export function describe(err: Error): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

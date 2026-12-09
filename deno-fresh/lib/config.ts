// The settings, read from the environment on the server only. Nothing in
// islands/ imports this file, so it never reaches the browser.
import { keyIdFromSecret } from '@purpleume/server';

export type Config = { apiSecret: string; passcode: string };

export function readConfig(): Config {
  return { apiSecret: Deno.env.get('PURPLEUME_API_SECRET') ?? '', passcode: Deno.env.get('ROOM_PASSCODE') ?? '' };
}

export function configError(c: Config): string | null {
  try {
    keyIdFromSecret(c.apiSecret);
  } catch {
    return 'Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)';
  }
  if (c.passcode.length < 12) return 'Set ROOM_PASSCODE to at least 12 characters';
  return null;
}

// The two settings, read from $app/env/private: server code only. A missing
// one is an error that says what to set.
import { error } from '@sveltejs/kit';
import { AccessToken } from '@purpleume/server';
import { HOST_PASSCODE, PURPLEUME_API_SECRET } from '$app/env/private';

export function apiSecret(): string {
  if (!PURPLEUME_API_SECRET) error(500, 'Set PURPLEUME_API_SECRET (see .env.example).');
  return PURPLEUME_API_SECRET;
}

/** The passcode that creates meetings. It stands in for your sign-in. */
export function hostPasscode(): string {
  if (!HOST_PASSCODE || HOST_PASSCODE.length < 12) error(500, 'Set HOST_PASSCODE to at least 12 characters (see .env.example).');
  return HOST_PASSCODE;
}

let signer: { secret: string; tokens: AccessToken } | undefined;
/** Signs tokens locally, with a key derived from the secret: no request to purpleUMe. */
export function accessToken(): AccessToken {
  const secret = apiSecret();
  if (signer?.secret !== secret) signer = { secret, tokens: new AccessToken({ apiSecret: secret }) };
  return signer.tokens;
}

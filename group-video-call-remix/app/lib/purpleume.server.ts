// Tokens for purpleUMe, signed locally with the API key secret, without a
// request to purpleUMe. Server-side only.
import { AccessToken } from '@purpleume/server';

import { apiSecret } from './config.server';

let tokens: AccessToken | undefined;
export function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

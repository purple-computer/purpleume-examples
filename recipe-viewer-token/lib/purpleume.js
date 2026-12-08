// The API key secret and what is made from it. Server-side only: the secret
// never reaches the page.
import { AccessToken } from '@purpleume/server';

import { ConfigError } from './http.js';

export function apiSecret() {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET on the server (see .env.example)');
  return secret;
}

let signer;
/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken() {
  return (signer ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** The passcode that lets someone on stage: a speaker who may publish. */
export function speakerPasscode() {
  const p = process.env.SPEAKER_PASSCODE;
  if (!p || p.length < 12) throw new ConfigError('Set SPEAKER_PASSCODE to at least 12 characters (see .env.example)');
  return p;
}

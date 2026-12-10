// What this server asks of purpleUMe: tokens, signed locally, and the REST
// API (who is in the room, and removing a fan when their time is up). The
// secret never reaches the app.
import { AccessToken, PurpleumeClient } from '@purpleume/server';

import { ConfigError } from './http.mjs';

export function apiSecret() {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

let tokens;
/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken() {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

let client;
export function rest() {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
/** For the tests: a stand-in for the REST client. */
export function setRest(c) {
  client = c;
}

/** True for the REST API's not_found: the room is empty, or the person is not in it. */
export function notFound(err) {
  return err?.code === 'not_found';
}

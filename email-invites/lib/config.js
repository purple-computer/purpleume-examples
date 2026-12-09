// Settings from the environment, and the clients made from them. Server-side
// only: the secrets never reach a page or an email.
import { AccessToken, PurpleumeClient } from '@purpleume/server';

import { ConfigError } from './http.js';

function need(name, hint = 'see .env.example') {
  const v = process.env[name];
  if (!v) throw new ConfigError(`Set ${name} on the server (${hint})`);
  return v;
}

export function apiSecret() {
  return need('PURPLEUME_API_SECRET');
}

let signer;
/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken() {
  return (signer ??= new AccessToken({ apiSecret: apiSecret() }));
}

let client;
/** The REST API: who is in the room, and removing a revoked invitee. */
export function purpleume() {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

export function webhookSecret() {
  return need('PURPLEUME_WEBHOOK_SECRET', 'the whsec_... of your webhook endpoint');
}

/** The organizer's passcode. It stands in for your own sign-in. */
export function hostPasscode() {
  const p = need('HOST_PASSCODE');
  if (p.length < 12) throw new ConfigError('Set HOST_PASSCODE to at least 12 characters (see .env.example)');
  return p;
}

/** Where this app is reachable, for the links in the emails: https://calls.example.com */
export function appUrl() {
  const u = need('APP_URL', 'the public address of this app, for the links in the emails');
  if (!/^https?:\/\/[^/]+$/.test(u.replace(/\/$/, ''))) throw new ConfigError('APP_URL must be like https://calls.example.com');
  return u.replace(/\/$/, '');
}

/** smtp://user:password@smtp.example.com:587 (or smtps://... for port 465). */
export function smtpUrl() {
  return need('SMTP_URL', 'the SMTP server of your mail provider');
}

/** The sender: Calls <invites@example.com>, on a domain with SPF and DKIM set up. */
export function mailFrom() {
  return need('MAIL_FROM');
}

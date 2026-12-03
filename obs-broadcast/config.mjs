// Shared by server.mjs and stream-key.mjs.
import { AccessToken } from '@purpleume/server';

const apiSecret = process.env.PURPLEUME_API_SECRET;
if (!apiSecret) {
  console.error('Set PURPLEUME_API_SECRET in .env (see .env.example).');
  process.exit(1);
}

// Tokens are signed locally, without a request to purpleUMe.
export const accessToken = new AccessToken({ apiSecret });

export const ROOM = 'broadcast';

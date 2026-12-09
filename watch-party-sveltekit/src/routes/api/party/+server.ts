// POST /api/party {"passcode", "video"}: the host starts a party and gets the
// invite to send to friends.
import { startParty } from '#lib/server/party.ts';
import { handle, hostPasscode } from '#lib/server/watch-party.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) =>
  handle(event, (body, apiSecret) => {
    const passcode = hostPasscode();
    if (passcode.length < 12) {
      console.error('Set HOST_PASSCODE to 12 or more characters (see .env.example).');
      return { status: 500, body: { error: 'Set HOST_PASSCODE (12 or more characters) on the server' } };
    }
    return startParty(apiSecret, passcode, body);
  });

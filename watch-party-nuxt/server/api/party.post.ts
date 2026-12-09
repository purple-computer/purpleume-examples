// POST /api/party {"passcode", "video"}: the host starts a party and gets the
// invite to send to friends.
import { startParty } from '../lib/party';

export default definePartyHandler((_event, body, apiSecret) => {
  const { hostPasscode } = partySettings();
  if (hostPasscode.length < 12) {
    console.error('Set HOST_PASSCODE to 12 or more characters (see .env.example).');
    return { status: 500, body: { error: 'Set HOST_PASSCODE (12 or more characters) on the server' } };
  }
  return startParty(apiSecret, hostPasscode, body);
});

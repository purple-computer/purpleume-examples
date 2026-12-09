// Prints the settings for OBS at the venue. The bearer token is the stream
// key: whoever has it can go live in the ceremony room, so it is printed here
// and never sent to a web page.
import { AccessToken } from '@purpleume/server';

import { VENUE_IDENTITY } from '../lib/shared';
import { roomName } from '../lib/wedding';

try {
  process.loadEnvFile('.env.local');
} catch {
  // No .env.local: the variables come from the environment.
}
const apiSecret = process.env.PURPLEUME_API_SECRET;
if (!apiSecret) {
  console.error('Set PURPLEUME_API_SECRET in .env.local (see .env.example).');
  process.exit(1);
}

const HOURS = 6;
const token = new AccessToken({ apiSecret }).mint({
  room: roomName(),
  // The same identity as the venue page: one sender at a time, the second replaces the first.
  identity: VENUE_IDENTITY,
  name: 'Venue',
  // Checked each time OBS connects, never while it is live. Cover the day
  // plus a margin for reconnects. The maximum is 24 hours.
  ttl: HOURS * 3600,
  grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false },
  maxResolution: '720p',
});

console.log(`In OBS, open Settings > Stream and enter:

Service:      WHIP
Server:       https://global.rtc.purpleume.com/whip
Bearer Token: ${token}

OBS can connect with this token for ${HOURS} hours. Treat it like a password.`);

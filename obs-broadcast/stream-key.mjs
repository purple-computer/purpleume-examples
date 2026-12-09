// purpleume:excerpt start
// Prints the settings for OBS. The bearer token is the stream key: whoever has
// it can go live, so it is printed here and never sent to the web page.
import { accessToken, ROOM } from './config.mjs';

const HOURS = 4;

const token = accessToken.mint({
  room: ROOM,
  identity: 'studio', // one encoder at a time: a second one replaces the first
  // Checked each time OBS connects, never while it is live. Cover the whole
  // event plus a margin for reconnects. The maximum is 24 hours.
  ttl: HOURS * 3600,
  grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false },
});

console.log(`In OBS, open Settings > Stream and enter:

Service:      WHIP
Server:       https://global.rtc.purpleume.com/whip
Bearer Token: ${token}

OBS can connect with this token for ${HOURS} hours. Treat it like a password.`);
// purpleume:excerpt end

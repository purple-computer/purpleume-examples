// Prints the Settings > Stream of each OBS instance. A Bearer Token is a
// stream key: whoever has it can go live as that camera, so it is printed
// here, on the production computer, and never sent to a web page.
//
//   npm run keys            every camera
//   npm run keys -- close   only the camera "close"
import { AccessToken } from '@purpleume/server';

import { parseCameras, streamKey, WHIP_URL } from './cameras.mjs';

const env = process.env;
const cameras = parseCameras(env.CAMERAS);
const hours = Number(env.STREAM_HOURS || 6);
if (!env.PURPLEUME_API_SECRET || !cameras.length || !(hours > 0)) {
  console.error('Set PURPLEUME_API_SECRET, CAMERAS (id:label,...) and STREAM_HOURS in .env');
  process.exit(1);
}
const signer = new AccessToken({ apiSecret: env.PURPLEUME_API_SECRET });
const only = process.argv.slice(2);
for (const camera of cameras.filter((c) => !only.length || only.includes(c.id))) {
  const token = streamKey(signer, { room: env.ROOM || 'multi-camera', camera, hours, maxResolution: env.MAX_RESOLUTION || '720p' });
  console.log(`${camera.label} (${camera.identity})
  Service:      WHIP
  Server:       ${WHIP_URL}
  Bearer Token: ${token}
`);
}
console.log(`Each OBS can connect with its token for ${Math.min(hours, 24)} hours. Treat them like passwords.`);

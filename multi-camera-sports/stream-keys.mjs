// Prints the Settings > Stream of each OBS camera at the ground. A Bearer
// Token is a stream key: whoever has it can go live as that angle, so it is
// printed here and never sent to a web page.
//
//   npm run keys             every angle
//   npm run keys -- goal-a   only the angle "goal-a"
import { AccessToken } from '@purpleume/server';

import { parseAngles, streamKey, WHIP_URL } from './cameras.mjs';

const env = process.env;
const angles = parseAngles(env.ANGLES);
const soundAngle = env.SOUND_ANGLE || angles[0]?.id;
const hours = Number(env.STREAM_HOURS || 4);
if (!env.PURPLEUME_API_SECRET || !angles.length || !(hours > 0)) {
  console.error('Set PURPLEUME_API_SECRET, ANGLES (id:label,...) and STREAM_HOURS in .env');
  process.exit(1);
}
if (!angles.some((a) => a.id === soundAngle)) {
  console.error(`SOUND_ANGLE ${soundAngle} is not one of ANGLES`);
  process.exit(1);
}
const signer = new AccessToken({ apiSecret: env.PURPLEUME_API_SECRET });
const only = process.argv.slice(2);
for (const angle of angles.filter((a) => !only.length || only.includes(a.id))) {
  const token = streamKey(signer, { room: env.ROOM || 'match', angle, soundAngle, hours, maxResolution: env.MAX_RESOLUTION || '720p' });
  console.log(`${angle.label} (${angle.identity})${angle.id === soundAngle ? ', with the sound' : ', picture only'}
  Service:      WHIP
  Server:       ${WHIP_URL}
  Bearer Token: ${token}
`);
}
console.log(`Each OBS can connect with its token for ${Math.min(hours, 24)} hours. Treat them like passwords.`);

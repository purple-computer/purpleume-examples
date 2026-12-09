// Starts the station's server with the settings from the environment (.env.example).
import { createApp } from './app.mjs';

const config = {
  apiSecret: process.env.PURPLEUME_API_SECRET ?? '',
  studioPasscode: process.env.STUDIO_PASSCODE ?? '',
  room: process.env.STATION_ROOM || 'station',
  stationName: process.env.STATION_NAME || 'purpleUMe Radio',
  trustProxy: process.env.TRUST_PROXY === '1',
};
for (const name of ['PURPLEUME_API_SECRET', 'STUDIO_PASSCODE']) {
  if (!process.env[name]) console.warn(`${name} is not set: see .env.example.`);
}

const port = Number(process.env.PORT || 3000);
createApp(config).listen(port, () => console.log(`Player: http://localhost:${port}/  Studio panel: http://localhost:${port}/studio`));

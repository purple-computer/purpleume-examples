// Starts the Express app with the settings from the environment (.env.example).
import { createApp } from './app.mjs';

const config = {
  apiSecret: process.env.PURPLEUME_API_SECRET ?? '',
  hostPasscode: process.env.HOST_PASSCODE ?? '',
  room: process.env.ROOM_NAME ?? '',
  trustProxy: process.env.TRUST_PROXY === '1',
};
if (!config.apiSecret) console.warn('Set PURPLEUME_API_SECRET: the /api routes answer 500 until then (see .env.example).');
if (!config.hostPasscode) console.warn('Set HOST_PASSCODE: the host cannot sign in until then (see .env.example).');

const port = Number(process.env.PORT || 3000);
// One process holds the stage: run a single instance (see the README).
createApp(config).listen(port, () => console.log(`Host: http://localhost:${port}/host  Viewers: http://localhost:${port}/`));

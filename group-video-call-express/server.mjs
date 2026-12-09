// Starts the Express app with the settings from the environment (.env.example).
import { createApp } from './app.mjs';

const config = {
  apiSecret: process.env.PURPLEUME_API_SECRET ?? '',
  hostPasscode: process.env.HOST_PASSCODE ?? '',
  trustProxy: process.env.TRUST_PROXY === '1',
};
if (!config.apiSecret) console.warn('Set PURPLEUME_API_SECRET: the /api routes answer 500 until then (see .env.example).');
if (config.hostPasscode.length < 12) console.warn('Set HOST_PASSCODE to at least 12 characters: nobody can create a meeting until then.');

const port = Number(process.env.PORT || 3000);
createApp(config).listen(port, () => console.log(`Open http://localhost:${port}`));

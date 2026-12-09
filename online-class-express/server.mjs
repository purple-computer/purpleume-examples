// Starts the Express app with the settings from the environment (.env.example).
import { createApp } from './app.mjs';

const config = {
  apiSecret: process.env.PURPLEUME_API_SECRET ?? '',
  teacherPasscode: process.env.TEACHER_PASSCODE ?? '',
  trustProxy: process.env.TRUST_PROXY === '1',
};
if (!config.apiSecret) console.warn('Set PURPLEUME_API_SECRET: the /api routes answer 500 until then (see .env.example).');
if (config.teacherPasscode.length < 8) console.warn('Set TEACHER_PASSCODE to at least 8 characters (see .env.example).');

const port = Number(process.env.PORT || 3000);
// One process holds the classes: run a single instance (see the README).
createApp(config).listen(port, () => console.log(`Open http://localhost:${port}`));

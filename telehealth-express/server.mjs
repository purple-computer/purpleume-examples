// Starts the Express app with the settings from the environment (.env.example).
import { createApp } from './app.mjs';

const config = {
  apiSecret: process.env.PURPLEUME_API_SECRET ?? '',
  clinicianPasscode: process.env.CLINICIAN_PASSCODE ?? '',
  webhookSecret: process.env.PURPLEUME_WEBHOOK_SECRET ?? '',
  trustProxy: process.env.TRUST_PROXY === '1',
};
for (const name of ['PURPLEUME_API_SECRET', 'CLINICIAN_PASSCODE']) {
  if (!process.env[name]) console.warn(`${name} is not set: see .env.example.`);
}

const port = Number(process.env.PORT || 3000);
// One process holds the visits and the open event streams: run a single instance (see the README).
createApp(config).listen(port, () => console.log(`Clinic: http://localhost:${port}/clinic`));

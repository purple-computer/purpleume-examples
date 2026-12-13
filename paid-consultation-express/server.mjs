// Starts the Express app with the settings from the environment (.env.example).
import { createApp } from './app.mjs';

const config = {
  apiSecret: process.env.PURPLEUME_API_SECRET ?? '',
  consultantPasscode: process.env.CONSULTANT_PASSCODE ?? '',
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? '',
  stripeApiBase: process.env.STRIPE_API_BASE ?? '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
  currency: process.env.CURRENCY ?? '',
  trustProxy: process.env.TRUST_PROXY === '1',
};
for (const name of ['PURPLEUME_API_SECRET', 'CONSULTANT_PASSCODE', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']) {
  if (!process.env[name]) console.warn(`${name} is not set: see .env.example.`);
}

const port = Number(process.env.PORT || 3000);
// One process holds the slots and bookings: run a single instance (see the README).
createApp(config).listen(port, () => console.log(`Clients: http://localhost:${port}   Consultant: http://localhost:${port}/consultant`));

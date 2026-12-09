// Starts the Express app with the settings from the environment (.env.example).
import { createApp } from './app.mjs';

const config = {
  apiSecret: process.env.PURPLEUME_API_SECRET ?? '',
  agentPasscode: process.env.AGENT_PASSCODE ?? '',
  allowedOrigins: process.env.ALLOWED_ORIGINS ?? '',
  trustProxy: process.env.TRUST_PROXY === '1',
};
for (const name of ['PURPLEUME_API_SECRET', 'AGENT_PASSCODE']) {
  if (!process.env[name]) console.warn(`${name} is not set: see .env.example.`);
}

const port = Number(process.env.PORT || 3000);
// One process holds the queue: run a single instance (see the README).
createApp(config).listen(port, () => {
  console.log(`Demo site: http://localhost:${port}   Agent console: http://localhost:${port}/agent`);
});

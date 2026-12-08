// Starts the Express app with the settings from the environment (.env.example).
import { createApp } from './app.mjs';

const list = (v) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

const config = {
  apiSecret: process.env.PURPLEUME_API_SECRET ?? '',
  webhookSecret: process.env.PURPLEUME_WEBHOOK_SECRET ?? '',
  hostPasscode: process.env.HOST_PASSCODE ?? '',
  viewerPasscode: process.env.VIEWER_PASSCODE ?? '',
  rooms: list(process.env.ROOMS ?? 'lobby'),
  corsOrigins: list(process.env.CORS_ORIGINS),
  trustProxy: process.env.TRUST_PROXY === '1',
};
if (!config.apiSecret || config.hostPasscode.length < 12) {
  console.warn('Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more): /login and /token answer 500 until then.');
}

const port = Number(process.env.PORT || 3000);
createApp(config).listen(port, () => console.log(`Listening on http://localhost:${port} (rooms: ${config.rooms.join(', ')})`));

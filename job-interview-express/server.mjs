// Starts the Express app with the settings from the environment (.env.example).
import { createApp } from './app.mjs';

const config = {
  apiSecret: process.env.PURPLEUME_API_SECRET ?? '',
  passcode: process.env.INTERVIEWER_PASSCODE ?? '',
  webhookSecret: process.env.PURPLEUME_WEBHOOK_SECRET ?? '',
  recorderUrl: process.env.RECORDER_URL ?? '',
  recorderSecret: process.env.RECORDER_SECRET ?? '',
  trustProxy: process.env.TRUST_PROXY === '1',
};
if (!config.apiSecret) console.warn('Set PURPLEUME_API_SECRET: the /api routes answer 500 until then (see .env.example).');
if (config.passcode.length < 12) console.warn('Set INTERVIEWER_PASSCODE to 12 or more characters: interviewers cannot sign in until then.');

const port = Number(process.env.PORT || 3000);
// Interviews live in this process's memory: run a single instance (see the README).
createApp(config).listen(port, () => console.log(`Open http://localhost:${port}`));

// Starts the class server with the settings from the environment (.env.example).
import { createServer } from 'node:http';

import { AccessToken, PurpleumeClient } from '@purpleume/server';

import { createHandler } from './app.mjs';

const env = process.env;
const apiSecret = env.PURPLEUME_API_SECRET ?? '';
if (!apiSecret) console.warn('Set PURPLEUME_API_SECRET: the API answers 500 until then.');
// Tokens are signed locally; the client calls the REST API (mute, close).
const signer = apiSecret ? new AccessToken({ apiSecret }) : null;
const client = apiSecret ? new PurpleumeClient({ apiSecret }) : null;

const handler = createHandler({
  signer,
  client,
  apiSecret,
  room: env.ROOM || 'classroom-204',
  classroomName: env.CLASSROOM_NAME || 'Room 204',
  cameraKey: env.CAMERA_KEY ?? '',
  teacherPasscode: env.TEACHER_PASSCODE ?? '',
  studentPasscode: env.STUDENT_PASSCODE ?? '',
  trustProxy: env.TRUST_PROXY === '1',
});

const port = Number(env.PORT || 3000);
const server = createServer(handler).listen(port, () => console.log(`Students: http://localhost:${port}/  Teacher: http://localhost:${port}/teacher`));
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => server.close(() => process.exit(0)));

// The token server on your computer and in a container: `npm run dev`, or
// `npm start` with the variables set by the host.
import { app } from './app.mjs';

const port = Number(process.env.PORT || 3001);

if (!process.env.PURPLEUME_API_SECRET || !process.env.CALL_PASSCODE) {
  console.warn('PURPLEUME_API_SECRET or CALL_PASSCODE is not set: /api/token will answer 500 (see .env.example).');
}

// All interfaces, so a container host can reach it; the app on your computer
// comes through adb reverse. /api/token answers only with the passcode.
app().listen(port, () => console.log(`Token server on http://localhost:${port}/api/token`));

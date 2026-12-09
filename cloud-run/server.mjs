// The container's entry point: reads the environment, connects the routes of
// app.mjs to Firestore, Firebase Authentication and the purpleUMe REST API,
// and listens on PORT, which Cloud Run sets.
//
// The two purpleUMe secrets come from Secret Manager as environment variables
// (gcloud run deploy --set-secrets, see README.md); nothing secret is in the image.
import { createServer } from 'node:http';

import { PurpleumeClient } from '@purpleume/server';

import { createApp } from './app.mjs';
import { verifyScheduler, verifyUser } from './auth.mjs';
import { firestoreStore } from './store.mjs';

const env = process.env;
const port = Number(env.PORT || 8080);
const projectId = env.FIREBASE_PROJECT_ID || env.GOOGLE_CLOUD_PROJECT || '';
const apiSecret = env.PURPLEUME_API_SECRET || '';
const webhookSecret = env.PURPLEUME_WEBHOOK_SECRET || '';

for (const [name, value] of Object.entries({ PURPLEUME_API_SECRET: apiSecret, PURPLEUME_WEBHOOK_SECRET: webhookSecret, FIREBASE_PROJECT_ID: projectId })) {
  if (!value) console.warn(`${name} is not set (see .env.example)`);
}

// Firestore is opened on the first request that needs it, so /healthz
// answers even before the service account has access.
let store;
const lazyStore = new Proxy({}, { get: (_, key) => (store ??= firestoreStore())[key] });

const app = createApp({
  apiSecret,
  webhookSecret,
  verifyUser: (idToken) => verifyUser(idToken, projectId),
  verifyScheduler: (token) => verifyScheduler(token, { audience: env.CATCH_UP_AUDIENCE ?? '', serviceAccount: env.SCHEDULER_SERVICE_ACCOUNT ?? '' }),
  store: lazyStore,
  client: apiSecret ? new PurpleumeClient({ apiSecret }) : null,
  allowedOrigin: env.ALLOWED_ORIGIN ?? '',
});

const server = createServer(app);
server.listen(port, () => console.log(`listening on ${port}`));

// Cloud Run sends SIGTERM before it stops an instance: finish the requests in flight.
process.on('SIGTERM', () => server.close(() => process.exit(0)));

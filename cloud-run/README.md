# A token and webhook service on Google Cloud Run

One small container for the server side of a purpleUMe app. `POST /token` checks the caller's Firebase Authentication ID token, looks up the room in Firestore, and returns a connection token. `POST /webhooks/purpleume` verifies purpleUMe's signature on the raw body and writes each event to Firestore once, with the participants' presence. `POST /tasks/catch-up`, called by Cloud Scheduler, reads `GET /v1/events` to fill in whatever was missed. The two purpleUMe secrets come from Secret Manager; nothing secret is in the image.

Minting a token is free: minutes are counted only while someone is in a room with it. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app.mjs`](app.mjs) | The routes on Node's `http` module: the token with grants by role, the webhook, the catch-up, CORS and `/healthz` |
| [`auth.mjs`](auth.mjs) | Checks Firebase ID tokens and Cloud Scheduler's OIDC token against Google's public keys with `jose` |
| [`store.mjs`](store.mjs) | Firestore: who may enter a room, events by id, presence, the catch-up cursor |
| [`server.mjs`](server.mjs) | The entry point: reads the environment, listens on `PORT`, stops cleanly on `SIGTERM` |
| [`Dockerfile`](Dockerfile), [`.gcloudignore`](.gcloudignore) | The container that `gcloud run deploy --source .` builds |
| [`test/`](test/) | Tests of every route with a memory store and stand-ins for the Google checks |

## Run it

You need Node.js 22 or later, the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install), a Google Cloud project with Firestore (native mode) and Firebase Authentication, and a purpleUMe account.

1. In the purpleUMe [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Check the service on your computer. The tests need no Google Cloud project:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/cloud-run
   npm install
   npm test
   ```

3. Put the secrets in Secret Manager. For the webhook secret, add an endpoint in the dashboard with any `https://` address for now and copy its signing secret (`whsec_...`); you change the address after the deploy.

   ```sh
   printf '%s' 'pum_sk_...' | gcloud secrets create purpleume-api-secret --data-file=-
   printf '%s' 'whsec_...' | gcloud secrets create purpleume-webhook-secret --data-file=-
   ```

4. Create a service account for the service, and let it read the two secrets and use Firestore:

   ```sh
   PROJECT=$(gcloud config get-value project)
   gcloud iam service-accounts create purpleume-run
   SA=purpleume-run@$PROJECT.iam.gserviceaccount.com
   for s in purpleume-api-secret purpleume-webhook-secret; do
     gcloud secrets add-iam-policy-binding $s --member=serviceAccount:$SA --role=roles/secretmanager.secretAccessor
   done
   gcloud projects add-iam-policy-binding $PROJECT --member=serviceAccount:$SA --role=roles/datastore.user
   ```

5. Deploy from this folder. `--allow-unauthenticated` lets browsers and purpleUMe reach it; the routes check the callers themselves:

   ```sh
   gcloud run deploy purpleume --source . --region us-west1 --allow-unauthenticated \
     --service-account $SA \
     --set-secrets PURPLEUME_API_SECRET=purpleume-api-secret:latest,PURPLEUME_WEBHOOK_SECRET=purpleume-webhook-secret:latest \
     --set-env-vars FIREBASE_PROJECT_ID=$PROJECT,ALLOWED_ORIGIN=https://$PROJECT.web.app
   ```

6. Set `https://<service URL>/webhooks/purpleume` as the address of the webhook endpoint in the dashboard, and send a test event from there. It appears in Firestore under `events`.
7. Add a room: a document `rooms/<room name>` with `members` (an array of Firebase uids) and `hosts` (uids who may also share their screen). Then, from your site, join with the signed-in user's ID token:

   ```js
   import { Room } from '@purpleume/rtc';
   import { getAuth } from 'firebase/auth';

   const getToken = async () => {
     const idToken = await getAuth().currentUser.getIdToken();
     const res = await fetch(`${SERVICE_URL}/token`, {
       method: 'POST',
       headers: { authorization: `Bearer ${idToken}`, 'content-type': 'application/json' },
       body: JSON.stringify({ room: 'math-101' }),
     });
     if (!res.ok) throw new Error((await res.json()).error);
     return (await res.json()).token;
   };
   const room = await Room.connect(await getToken(), { getToken });
   ```

### Catch-up with Cloud Scheduler

```sh
gcloud iam service-accounts create purpleume-scheduler
SCHED=purpleume-scheduler@$PROJECT.iam.gserviceaccount.com
URL=$(gcloud run services describe purpleume --region us-west1 --format 'value(status.url)')
gcloud run services update purpleume --region us-west1 \
  --update-env-vars CATCH_UP_AUDIENCE=$URL/tasks/catch-up,SCHEDULER_SERVICE_ACCOUNT=$SCHED
gcloud scheduler jobs create http purpleume-catch-up --location us-west1 --schedule '*/15 * * * *' \
  --http-method POST --uri $URL/tasks/catch-up --oidc-service-account-email $SCHED --oidc-token-audience $URL/tasks/catch-up
```

## How it works

1. **Who is calling.** The client sends its Firebase ID token as `Authorization: Bearer`. `verifyUser` checks its signature against the keys Google publishes for Firebase, and that its issuer and audience name your Firebase project. The service needs no Firebase Admin SDK and no key file for this.
2. **Which room.** `rooms/<room>` in Firestore lists who may enter. A uid in `hosts` gets `sources: ['camera', 'microphone', 'screen']`, one in `members` the camera and microphone, anyone else `403`. The identity is the uid, so a reconnect comes back as the same participant, and the token is valid for 10 minutes to join.
3. **Webhooks on the raw body.** `readRawBody` collects the bytes as they arrived and `verifyWebhookRequest` checks the `Purpleume-Signature` header before anything parses them.
4. **Each event once.** The event is written with `create()` to `events/<event id>`. A retry or resend of the same id fails with `ALREADY_EXISTS` and is answered `200`, so purpleUMe stops retrying, and nothing is written twice.
5. **Presence.** `participant.joined` and `participant.left` set `rooms/<room>/presence/<identity>` in a transaction that keeps the state of the newest event: deliveries are not ordered, and an older `left` does not undo a newer `joined`. Other parts of your app (a Firebase client listening to the document) can show who is in the room.
6. **Catch-up.** Cloud Scheduler calls `POST /tasks/catch-up` with an OIDC token for the scheduler's service account; `verifyScheduler` checks that it is signed by Google, for this URL, and from that account. The route lists `GET /v1/events` from the cursor in `meta/catch-up`, passes each event through the same `create()` (events that came by webhook are skipped by id), and moves the cursor.
7. **Scaling to zero.** Firestore is opened on the first request that needs it, `/healthz` answers at once, and `SIGTERM` lets the requests in flight finish. Events that arrive while no instance runs wake one up; the catch-up covers deploys and outages.

## Webhooks

Add the endpoint in the dashboard (step 6). Leave the event list empty to receive all types; unknown types are stored and answered `202` like the others. The secret is the `whsec_...` of that endpoint. After `POST /v1/webhooks/{id}/rotate-secret`, add a new version of `purpleume-webhook-secret` and deploy a new revision within 24 hours; deliveries carry both signatures until then.

## Before you go live

- **Rooms in Firestore.** Your app writes `rooms/<room>`; do not let clients write it. Firestore security rules should deny client writes to `rooms`, `events` and `meta`.
- **One region.** Run the service in one region near your Firestore database. Requests to purpleUMe go to `api.purpleume.com` whichever region it is.
- **Minimum instances.** The SDK calls `/token` when it reconnects. A cold start adds a delay there; `--min-instances 1` removes it.
- **Long work after a webhook.** purpleUMe waits 10 seconds for an answer. Do slow work from a Firestore trigger (Cloud Functions or Eventarc) on `events`, not in the request.
- **Request limits.** Add Cloud Armor or API Gateway in front if the token route needs rate limiting, and set a spending limit in the purpleUMe dashboard.
- **The secrets.** Keep them in Secret Manager. Do not put them in `--set-env-vars`, in the image, or in `.env` files you upload.

## If it does not work

| What you see | What to do |
| --- | --- |
| `sign in first` (401) from `/token` | The ID token is missing, expired, or from another Firebase project than `FIREBASE_PROJECT_ID` |
| `not a member of this room` (403) | Add the uid to `members` (or `hosts`) of `rooms/<room>` |
| `PERMISSION_DENIED` in the logs | The service account lacks `roles/datastore.user`, or the service runs as another account |
| `Set PURPLEUME_API_SECRET on the server` | Deploy with `--set-secrets`, and check that the service account may access the secret |
| A CORS error in the browser | `ALLOWED_ORIGIN` does not match your site's origin exactly |
| `rejected a delivery` in the logs | The secret is not the one of this endpoint, or something between purpleUMe and the service changed the body |
| `only Cloud Scheduler may call this` (401) | `CATCH_UP_AUDIENCE` must equal the job's `--oidc-token-audience`, and `SCHEDULER_SERVICE_ACCOUNT` its service account |
| `unauthorized` when joining | The API key was revoked, or the secret in Secret Manager is incomplete |

## Test

```sh
npm test
```

runs the route tests against the service on a local port with a memory store (tokens for members and hosts, 401 and 403 and 400, CORS, a signed webhook stored once, presence in the order of events, forged, changed and re-encoded deliveries, unknown types, the catch-up with its cursor, missing secrets), and the tests of the Firebase and Cloud Scheduler checks with keys made in the test (project, key, expiry, audience, service account). No request goes to Google or to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/), [REST API](https://purpleume.com/docs/api/).

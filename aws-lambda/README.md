# A token endpoint on AWS Lambda

Two Lambda functions behind one API Gateway HTTP API: `POST /token` gives a signed-in user a purpleUMe connection token, and `POST /webhooks/purpleume` receives purpleUMe webhooks. The HTTP API's JWT authorizer checks the user's token (Cognito, Auth0 or any OIDC issuer) before the function runs, the function decides the room and the grants from the verified claims, and the API key secret stays in Secrets Manager. Your front end can be a static site or a mobile app.

Minting a token is free: minutes are counted only while someone is in a room with it. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`src/token.mjs`](src/token.mjs) | The token function: reads the JWT claims API Gateway passes, checks the room, picks the grants by group, signs the token with `@purpleume/server` |
| [`src/webhook.mjs`](src/webhook.mjs) | The webhook function: rebuilds the raw body, verifies the signature, writes the event to DynamoDB once per event id |
| [`src/secrets.mjs`](src/secrets.mjs) | Reads a secret from Secrets Manager once per container and keeps it for warm invocations |
| [`template.yaml`](template.yaml) | AWS SAM: the HTTP API with the JWT authorizer and CORS, both functions, IAM permission to read only their own secret, the DynamoDB table |
| [`events/`](events/) | Sample API Gateway events for `sam local invoke` |
| [`test/`](test/) | Tests of both handlers with stand-ins for Secrets Manager and DynamoDB |

## Run it

You need Node.js 22 or later, the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html), an AWS account and a purpleUMe account.

1. In the purpleUMe [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Check the handlers on your computer. The tests sign their own tokens and deliveries:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/aws-lambda
   npm install
   npm test
   ```

3. Put the API key secret in Secrets Manager, and note the ARN it prints:

   ```sh
   aws secretsmanager create-secret --name purpleume/api-key --secret-string 'pum_sk_...'
   ```

   For the webhook function, add an endpoint in the dashboard with any `https://` address for now, copy its signing secret (`whsec_...`) and store it the same way as `purpleume/webhook`. You change the address after the deploy.
4. Build and deploy. `--guided` asks for the parameters: the two ARNs, the issuer and audience of your users' JWTs (for a Cognito user pool, `https://cognito-idp.<region>.amazonaws.com/<pool id>` and the app client id), and the origin of your site:

   ```sh
   sam build
   sam deploy --guided
   ```

5. The outputs show `TokenUrl` and `WebhookUrl`. Set `WebhookUrl` as the address of the webhook endpoint in the dashboard, and send a test event from there.
6. From your site, call the token URL with the user's JWT and join:

   ```js
   import { Room } from '@purpleume/rtc';

   const getToken = async () => {
     const res = await fetch(TOKEN_URL, {
       method: 'POST',
       headers: { authorization: `Bearer ${idToken}`, 'content-type': 'application/json' },
       body: JSON.stringify({ room: 'standup' }),
     });
     if (!res.ok) throw new Error((await res.json()).error);
     return (await res.json()).token;
   };
   const room = await Room.connect(await getToken(), { getToken });
   ```

To run a handler locally without deploying, put the secrets in an `env.json` (it is in `.gitignore`) and invoke it with a sample event:

```sh
echo '{"TokenFunction": {"PURPLEUME_API_SECRET": "pum_sk_..."}}' > env.json
sam local invoke TokenFunction --event events/token.json --env-vars env.json
```

`events/webhook.json` has no valid signature, so the webhook function answers `400`: that is the check at work.

## How it works

1. **The authorizer first.** The HTTP API's JWT authorizer verifies the `Authorization: Bearer` token against your issuer and audience. Requests without a valid one never reach the function. The verified claims arrive in `event.requestContext.authorizer.jwt.claims`.
2. **Identity and grants from the claims.** The identity is the `sub` claim, so the same user gets the same identity on every reconnect. The groups come from `cognito:groups` (or `groups`); API Gateway passes a list claim as a string such as `"[hosts viewers]"`, which `groupsOf` splits. Members of `hosts` may publish the camera, microphone and screen; members of `viewers` get `publish: false`; everyone else the camera and microphone. Rooms whose name starts with `staff-` are refused to anyone who is not a host.
3. **The secret once per container.** `loadSecret` keeps the Secrets Manager call's promise in module scope. A cold start reads it once; warm invocations reuse the signer and make no call. A failed read is not kept, so the next invocation tries again.
4. **Short tokens.** The token is valid for 10 minutes. People already in the room stay connected after it expires; when the SDK reconnects, it calls `getToken`, which calls the function again.
5. **Webhooks on the raw body.** API Gateway gives the body as text, or as base64 when it treats it as binary. `rawBody` turns it back into the original bytes once, and `verifyWebhookRequest` checks the `Purpleume-Signature` header against them before anything parses the JSON.
6. **Each event once.** `PutItem` with `attribute_not_exists(id)` stores the first copy of an event; a retry or a resend of the same id fails the condition and is answered `200`, so purpleUMe stops retrying. Items expire after 30 days through the table's TimeToLive.

## Webhooks

The webhook function is optional; the token endpoint works without it. To leave it out, delete `WebhookFunction` and `EventsTable` from `template.yaml`. Your endpoint receives every event type unless you choose some in the dashboard; unknown types are stored and answered `202` like the others.

## Before you go live

- **Who may enter which room.** `grantsFor` in [`src/token.mjs`](src/token.mjs) is the place for your rule. Check the room against your own data there (a booking, a team, a ticket), not only the name.
- **CORS.** `AllowedOrigin` is your site's origin. Mobile apps do not need it.
- **Cold starts.** The SDK calls the token endpoint when it reconnects, so a slow cold start delays a reconnect. Arm64 and 256 MB keep it short; add provisioned concurrency if your users notice.
- **Long work after a webhook.** purpleUMe waits 10 seconds for an answer. Do slow work from the table's DynamoDB Stream in another function, not in the webhook function.
- **Missed events.** An endpoint that fails for about 24 hours, or is disabled, does not get those events later. Read them with `GET /v1/events?since=...` and write the ones whose id is not in the table.
- **Throttling.** Set a throttling limit on the HTTP API's stage, and a spending limit in the purpleUMe dashboard.
- **The secrets.** Keep them in Secrets Manager. Do not put them in the template, in plain Lambda environment variables of the deployed function, or in `samconfig.toml`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `{"message":"Unauthorized"}` from API Gateway | The JWT is missing, expired, or from another issuer or audience than the parameters say |
| `sign in first` (401) | The function was called without the authorizer, for example from the Lambda console; call it through the HTTP API |
| `this room is for hosts` (403) | Add the user to the `hosts` group, or use a room whose name does not start with `staff-` |
| `the token endpoint is not configured` (500), `AccessDeniedException` in the logs | The function may not read the secret: check `ApiKeySecretArn` and the function's policy |
| A CORS error in the browser | `AllowedOrigin` does not match your site's origin exactly (scheme, host and port) |
| `rejected a delivery` in the webhook function's log | The secret is not the one of this endpoint, or the body was changed on the way |
| `ResourceNotFoundException` in the webhook function's log | `EVENTS_TABLE` does not name the table; deploy with the template |
| `unauthorized` when joining | The API key was revoked or the secret in Secrets Manager is incomplete |

## Test

```sh
npm test
```

runs the tests of the token function (identity and name from the claims, grants by group, `staff-` rooms, missing claims, bad room names, base64 bodies, a missing secret, one read per container, the sample event) and of the webhook function (a signed delivery stored by id, a repeat stored once, base64 bodies, another secret, a changed or re-encoded body, unknown types, a missing secret). No request goes to AWS or to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/), [reconnection](https://purpleume.com/docs/reconnection/).

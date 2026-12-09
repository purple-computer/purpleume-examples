# A token endpoint in Spring Boot

purpleUMe has no Java SDK, but a Spring Boot backend can still run rooms: it only has to issue connection tokens. This example is a Spring Boot 4 app with one secured endpoint, `POST /api/rooms/{room}/token`. Spring Security keeps the sign-in in the session and guards the endpoint, the grants come from the user's role, and a `TokenService` bean makes the token one of two ways: signed in the JVM with the JDK's own Ed25519, following the [concepts page](https://purpleume.com/docs/concepts/), or asked from `POST /v1/tokens` with `RestClient`. The media runs in the browser with the Web SDK; a test page in `static/` lets two browsers call each other through it.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`TokenController.java`](src/main/java/com/example/tokenendpoint/TokenController.java) | `POST /api/rooms/{room}/token`: the room check, the identity from the session, the grants of each role |
| [`SecurityConfig.java`](src/main/java/com/example/tokenendpoint/SecurityConfig.java) | The `SecurityFilterChain`: sign-in required on `/api/rooms/**`, CSRF protection for a JavaScript page, 401 instead of a login page |
| [`AuthController.java`](src/main/java/com/example/tokenendpoint/AuthController.java) | `POST /api/login`, a stand-in for your sign-in: a passcode gives the role `HOST` or `VIEWER`, and the session keeps a `RoomUser` with a new identity |
| [`TokenService.java`](src/main/java/com/example/tokenendpoint/TokenService.java), [`LocalTokenService.java`](src/main/java/com/example/tokenendpoint/LocalTokenService.java), [`RestTokenService.java`](src/main/java/com/example/tokenendpoint/RestTokenService.java) | The two ways to make a token; `TOKEN_MODE` (`local` or `rest`) chooses the bean with `@ConditionalOnProperty` |
| [`PurpleumeToken.java`](src/main/java/com/example/tokenendpoint/PurpleumeToken.java) | The signer: key derivation with HMAC-SHA256, the JSON written byte for byte, Ed25519 from `java.security` |
| [`PurpleumeProperties.java`](src/main/java/com/example/tokenendpoint/PurpleumeProperties.java), [`application.properties`](src/main/resources/application.properties) | The settings as a `@ConfigurationProperties` record, read from environment variables |
| [`static/index.html`](src/main/resources/static/index.html) | The test page: signs in, asks for a token, joins with `@purpleume/rtc` from a CDN |
| [`src/test/`](src/test/java/com/example/tokenendpoint/) | JUnit: the signer against the SDKs' test vectors in `testdata/`, the whole app on a random port, `RestTokenService` against a stand-in API |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | The container, the Render Blueprint, the Railway settings, and the checks CI runs |

## Run it

You need JDK 21 and a purpleUMe account. The Maven wrapper (`./mvnw`) downloads Maven itself.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the app with the secret and the passcodes in the environment:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/token-spring-boot
   cp .env.example .env      # then fill in the values
   set -a; . ./.env; set +a  # PowerShell: $env:PURPLEUME_API_SECRET = "pum_sk_..."; $env:HOST_PASSCODE = "..."
   ./mvnw spring-boot:run    # Windows: mvnw.cmd spring-boot:run
   ```

3. Open http://localhost:8080 in a normal window and in a private window. Sign in with the host passcode in both, pick the room `lobby` and click **Join**. Use headphones, or the two windows will feed back.
4. Sign in with the viewer passcode in a third window: it sees and hears the hosts and publishes nothing.

To ask the REST API for each token instead of signing locally, start it with `TOKEN_MODE=rest`.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `token-spring-boot/render.yaml`. Render asks for the secret and the passcodes, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `token-spring-boot`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `VIEWER_PASSCODE`, `ROOMS` and `SERVER_FORWARD_HEADERS_STRATEGY=native` in the service's variables, and give it a public domain.

## How it works

1. **Settings.** `application.properties` maps the environment variables to `purpleume.*`, and `PurpleumeProperties` binds them as a record. Empty values do not stop the app (the health check answers either way); the endpoints that need a value answer 500 with what to set.
2. **Sign-in.** `POST /api/login` stands in for form login, OAuth2 login or your identity provider: the host passcode gives `ROLE_HOST`, the viewer passcode `ROLE_VIEWER`. It makes a `RoomUser` with the identity `user-<uuid>` and the name, changes the session id, and saves the security context in the session with `HttpSessionSecurityContextRepository`.
3. **The filter chain.** `/api/rooms/**` requires a signed-in user; anything else is open. `csrf.spa()` sets the `XSRF-TOKEN` cookie, and the page sends it back in `X-XSRF-TOKEN` with every POST, which a form on another site cannot do. An unauthenticated request gets 401, not a redirect or a Basic prompt.
4. **The endpoint.** `TokenController` refuses a room that is not in `ROOMS` with 403 (look up the user's membership here in your application), takes the identity and name from `@AuthenticationPrincipal RoomUser`, never from the request, and sets the grants from the role. Hosts: publish, subscribe, camera, microphone and screen. Viewers: `publish: false`, `sources: []`. Both `message: false`, because the page has no chat. Every field is written out, because anything left out is allowed. The token is valid for ten minutes.
5. **Local signing** (`TOKEN_MODE=local`, the default). `LocalTokenService` fills in the claims (region `global`, a random `jti`), and `PurpleumeToken.signClaims` derives the key id and the Ed25519 seed from the secret with HMAC-SHA256, writes the header and payload JSON member by member, and signs with `Signature.getInstance("Ed25519")`. The JDK takes the 32-byte seed as the private key (`EdECPrivateKeySpec`), so no JWT or crypto library is needed. No request goes to purpleUMe.
6. **The REST path** (`TOKEN_MODE=rest`). `RestTokenService` posts the room, identity, name, ttl and grants to `POST /v1/tokens` with the API key as Bearer, through a `RestClient` with a 5-second connect and 10-second read timeout. An error answer becomes `PurpleumeApiException` with the API's code and request id, and the page gets 502.
7. **getToken.** The page passes `getToken` to `Room.connect`, so the SDK posts to the same endpoint when it reconnects. The session keeps the identity the same. An Android or iOS app calls the endpoint the same way with its own session.

## Before you go live

- **Your sign-in.** Replace `/api/login` and the passcodes with your authentication, and check the user's membership of the room in `TokenController`. Use your user id as the identity.
- **Sessions with several instances.** The session lives in the memory of one instance: a restart signs everybody out, and a second instance does not know the first one's sessions. Use Spring Session (JDBC or Redis) before you run more than one.
- **Proxies.** Behind Render's or Railway's proxy, set `SERVER_FORWARD_HEADERS_STRATEGY=native`, so that the app sees `https` and marks the session cookie `Secure`.
- **Rate limits.** Limit the sign-in and the token endpoint per user and per address (a filter, or your gateway), and set a spending limit in the dashboard.
- **The signer.** `PurpleumeToken.java` must keep producing the vectors in `src/test/resources/testdata/` byte for byte; the tests check it. Run them after any change to it.
- **Local or REST.** Local signing needs no round trip per join, which matters on every reconnect. The REST path keeps the key derivation at purpleUMe and checks the account at minting; it adds a call to the path of every join.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set HOST_PASSCODE (12 characters or more) on the server` or `Set PURPLEUME_API_SECRET on the server` | Set them in the environment and restart |
| `PURPLEUME_API_SECRET is not an API key secret` | Copy the whole secret, `pum_sk_` and the rest, without quotes or spaces |
| `wrong passcode` | Type `HOST_PASSCODE` or `VIEWER_PASSCODE` exactly |
| `/api/rooms/.../token: HTTP 401` | Sign in again: the session is missing or expired (8 hours), or the app restarted |
| `/api/rooms/.../token: HTTP 403` or `/api/login: HTTP 403` with no message | The `XSRF-TOKEN` cookie is missing or old: reload the page |
| `you may not enter this room` | The room is not in `ROOMS` |
| `purpleUMe answered unauthorized` | `TOKEN_MODE=rest`: the secret is incomplete or the key was revoked; the log has the request id |
| `unauthorized` when joining | Check the secret and that the key has not been revoked; run the tests to check the signer |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |

## Test

```sh
./mvnw test
```

checks the signer against the test vectors of the purpleUMe SDKs (key material, seed, header, payload and the whole token, byte for byte, and the signature with the vectors' public key), then the whole app on a random port: sign-in, the identity and grants in the token for each role, the same identity again for `getToken`, no token without a sign-in, outside `ROOMS` or without the CSRF header, sign-out, and `RestTokenService` against a stand-in for `POST /v1/tokens`. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs the same tests and, where Docker is available, builds the image and checks `/healthz`.

More: [documentation](https://purpleume.com/docs/), [rooms and tokens](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/), [browser SDK](https://purpleume.com/docs/web-sdk/).

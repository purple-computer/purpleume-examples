# A token endpoint in Kotlin with Ktor

purpleUMe has no Kotlin server SDK, but a Kotlin backend can still run rooms: it only has to issue connection tokens. This example is a Ktor server that signs users in with a bearer session, the way an Android app talks to its own API, and answers `POST /api/rooms/{room}/token` inside `authenticate`. The token comes from one of the two ways in the [concepts page](https://purpleume.com/docs/concepts/): signed on the JVM with Ed25519 (`TOKEN_MODE=local`, no network), or from `POST /v1/tokens` with the Ktor client (`TOKEN_MODE=rest`). A test page at `/` lets two browsers call each other through it.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`src/main/kotlin/example/tokens/Application.kt`](src/main/kotlin/example/tokens/Application.kt) | The Ktor module: sign-in (`POST /api/login`, a stand-in for yours), bearer authentication, the token route, rate limits, `GET /healthz` |
| [`src/main/kotlin/example/tokens/Rooms.kt`](src/main/kotlin/example/tokens/Rooms.kt) | The settings, the grants of each role, the room check, `issueFor`, and the sessions |
| [`src/main/kotlin/example/tokens/TokenIssuer.kt`](src/main/kotlin/example/tokens/TokenIssuer.kt) | `LocalTokenIssuer` (signs here) and `RestTokenIssuer` (asks `POST /v1/tokens`) |
| [`src/main/kotlin/example/tokens/PurpleumeToken.kt`](src/main/kotlin/example/tokens/PurpleumeToken.kt) | The signer, the same steps as [token-without-sdk](../token-without-sdk/): key derivation, the JSON written byte for byte, Ed25519 from `java.security` |
| [`src/main/kotlin/example/tokens/Api.kt`](src/main/kotlin/example/tokens/Api.kt) | The `@Serializable` request and response classes, to share with an Android app |
| [`src/main/resources/static/index.html`](src/main/resources/static/index.html) | The test page: signs in, asks for a token, joins with `@purpleume/rtc` from a CDN |
| [`src/test/`](src/test/) | The signer against the SDKs' test vectors, and the routes with `testApplication` and a mock of the REST API |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | The container, the Render Blueprint, the Railway settings and the CI checks |

## Run it

You need JDK 21 (the build asks for it through Gradle's toolchain) and a purpleUMe account. The Gradle wrapper downloads Gradle itself.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Set the secret and two passcodes in your shell (or in your IDE's run configuration), outside the repository:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/token-kotlin-ktor
   export PURPLEUME_API_SECRET=pum_sk_...
   export HOST_PASSCODE="a host passcode"
   export VIEWER_PASSCODE="a viewer passcode"
   ```

   [`.env.example`](.env.example) lists every variable.

3. Start the server:

   ```sh
   ./gradlew run
   ```

4. Open http://localhost:8080 in a normal window and in a private window. Sign in with the host passcode in both, pick the room `lobby` and click **Join**. Use headphones, or the two windows will feed back. Sign in with the viewer passcode in a third window to watch without a camera.

To get tokens from the REST API instead, start it with `TOKEN_MODE=rest`.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `token-kotlin-ktor/render.yaml`. Render asks for the secret and the passcodes, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `token-kotlin-ktor`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `VIEWER_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

The [`Dockerfile`](Dockerfile) builds a fat jar with the Ktor Gradle plugin (`buildFatJar`) and runs it on distroless Java 21 as a user other than root.

## How it works

1. **Settings.** `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `VIEWER_PASSCODE`, `ROOMS` and `TOKEN_MODE` are read from the environment into `Settings`. While something is missing, `/healthz` still answers 200 and sign-in answers 500 with what to set.
2. **Sign-in.** `POST /api/login` stands in for your own login: the host passcode gives the role `host`, the viewer passcode `viewer`, compared in constant time. It answers a random session token, kept in memory for 8 hours, with an identity `user-<random>` made once. The page keeps the session in memory and sends it as `Authorization: Bearer ...`, as an Android app does.
3. **The route.** `POST /api/rooms/{room}/token` sits in `authenticate("session")`: Ktor's bearer provider looks the session up and answers 401 when it is unknown or expired. `RoomTokens.mayEnter` checks the role and the room list; anything else is 403. In your application, look up the user's membership in your database there.
4. **Grants per role.** Hosts: publish, subscribe, camera, microphone and screen. Viewers: `publish: false`, `sources: []`. Both `message: false`, because the page has no chat. Every field is written out, because anything left out is allowed. Identity, name and grants come from the session, never from the request.
5. **Local signing** (`LocalTokenIssuer`). The key id and the Ed25519 seed are derived from the secret with HMAC-SHA256 (`javax.crypto.Mac`), the header and payload JSON are written member by member, and `java.security.Signature.getInstance("Ed25519")` signs, with the seed wrapped in a PKCS#8 key. The region is `global`, the lifetime ten minutes. No request goes to purpleUMe.
6. **REST** (`RestTokenIssuer`). A `suspend` call to `POST https://api.purpleume.com/v1/tokens` with the API key secret as Bearer, from one Ktor `HttpClient` with the CIO engine made at startup, with a 5-second timeout. The coroutine waits without holding a thread. A refusal (for example `unauthorized`) becomes a 502 with purpleUMe's error code.
7. **getToken.** The page passes `getToken` to `Room.connect`, so the SDK posts to the same route when it reconnects. The session keeps the identity the same.
8. **Limits.** Ktor's `RateLimit` plugin allows 10 sign-ins a minute per client address and 30 tokens a minute per session.

## Use it from an Android app

Put [`Api.kt`](src/main/kotlin/example/tokens/Api.kt) in a Gradle module that the server and the app both depend on, so a renamed field breaks the build rather than a call. In the app, sign in with your own login, then fetch the token from a coroutine and connect with the [Android SDK](https://purpleume.com/docs/android-sdk/):

```kotlin
suspend fun fetchToken(room: String): String =
    http.post("$server/api/rooms/$room/token") { bearerAuth(session) }.body<TokenResponse>().token

val room = Room.connect(context, fetchToken("lobby"), ConnectOptions(getToken = { fetchToken("lobby") }))
```

Ask for the `CAMERA` and `RECORD_AUDIO` permissions before `publishCamera()` and `publishMicrophone()`. Nothing in the shared module is secret: it ships inside the app. The API key secret stays on the server.

## Before you go live

- **Your sign-in.** Replace `/api/login` and the passcodes with your authentication (for example Ktor's `jwt` provider with the tokens your login issues), and make `RoomTokens.mayEnter` look up the user's membership. Use your user id as the identity.
- **Sessions.** They live in the memory of one instance and are gone after a restart. Keep them in your database, or use signed tokens, before you run more than one instance.
- **Proxies.** Set `TRUST_PROXY=1` only behind a proxy that writes `X-Forwarded-For` itself, as Render's and Railway's do; otherwise a client could pick the address the rate limit counts.
- **Spending.** Set a spending limit in the dashboard.
- **The signer.** `PurpleumeToken.kt` must keep producing the vectors in `src/test/resources/` byte for byte; the tests check it. Run them after any change to it.
- **Local or REST.** Local signing needs no network round trip per token and works while the API is unreachable. `POST /v1/tokens` fills in the project's default region and checks that the account can be used, at the cost of a request per token.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)` | Set the variable in the shell or the service, and restart |
| `Set HOST_PASSCODE to 12 characters or more` | Use a longer passcode |
| `Wrong passcode` | Type `HOST_PASSCODE` or `VIEWER_PASSCODE` exactly |
| `/api/rooms/.../token: HTTP 401` | Sign in again: the session is missing, expired (8 hours) or from before a restart |
| `You may not enter this room` | The room is not in `ROOMS` |
| `purpleUMe refused the token: unauthorized` | `TOKEN_MODE=rest`: check that the secret is complete and that the key has not been revoked |
| `unauthorized` when joining | Check the secret, then run the tests to check the signer |
| `HTTP 429` | Wait a minute; behind a proxy, set `TRUST_PROXY=1` so that clients are counted one by one |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `Cannot find a Java installation ... matching languageVersion=21` | Install JDK 21 and point `JAVA_HOME` at it |

## Test

```sh
./gradlew test
```

checks the signer against the test vectors of the purpleUMe SDKs (key material, seed, header, payload and the whole token, byte for byte, and the JSON escaping corners), then the routes in memory with `testApplication`: sign-in, the bearer session, the room check, the identity and grants in the token, sign-out, the rate limit, the missing settings, and the REST mode against a mock of `POST /v1/tokens`. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs the same and then builds the image and checks `/healthz`.

More: [documentation](https://purpleume.com/docs/), [rooms and tokens](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/), [Android SDK](https://purpleume.com/docs/android-sdk/), [browser SDK](https://purpleume.com/docs/web-sdk/).

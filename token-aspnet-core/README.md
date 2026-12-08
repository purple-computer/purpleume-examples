# A token endpoint in ASP.NET Core

purpleUMe has no C# SDK, but a .NET backend can still run rooms: it only has to issue connection tokens. This example is an ASP.NET Core minimal API that signs users in with a cookie, checks with an authorization policy that they may enter the room in the route, and signs the token itself with Ed25519, following the [concepts page](https://purpleume.com/docs/concepts/). The media runs in the browser with the Web SDK; a test page in `wwwroot/` lets two browsers call each other through it.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`TokenEndpoint/Program.cs`](TokenEndpoint/Program.cs) | Cookie sign-in (`POST /api/login`, a stand-in for yours), the `RoomMember` policy, `POST /api/rooms/{room}/token`, `GET /healthz` |
| [`TokenEndpoint/RoomTokens.cs`](TokenEndpoint/RoomTokens.cs) | The settings (`PurpleumeOptions`), the grants of each role, the room check and `MintFor` |
| [`TokenEndpoint/PurpleumeToken.cs`](TokenEndpoint/PurpleumeToken.cs) | The token signer, copied from [token-without-sdk](../token-without-sdk/csharp/): key derivation, the JSON written byte for byte, Ed25519 with BouncyCastle |
| [`TokenEndpoint/wwwroot/index.html`](TokenEndpoint/wwwroot/index.html) | The test page: signs in, asks for a token, joins with `@purpleume/rtc` from a CDN |
| [`TokenEndpoint.Tests/`](TokenEndpoint.Tests/) | xUnit: the signer against the SDKs' test vectors in `testdata/`, and the endpoints through `WebApplicationFactory` |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container, the Render Blueprint and the Railway settings |

## Run it

You need the .NET 8 SDK and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Keep the secret and the passcodes in user-secrets, outside the repository:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/token-aspnet-core
   dotnet user-secrets --project TokenEndpoint set PURPLEUME_API_SECRET pum_sk_...
   dotnet user-secrets --project TokenEndpoint set HOST_PASSCODE "a host passcode"
   dotnet user-secrets --project TokenEndpoint set VIEWER_PASSCODE "a viewer passcode"
   ```

   Environment variables with the same names work too ([`.env.example`](.env.example) lists them).

3. Start the app:

   ```sh
   dotnet run --project TokenEndpoint
   ```

4. Open http://localhost:3000 in a normal window and in a private window. Sign in with the host passcode in both, pick the room `lobby` and click **Join**. Use headphones, or the two windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `token-aspnet-core/render.yaml`. Render asks for the secret and the passcodes, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `token-aspnet-core`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `VIEWER_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **Settings.** `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `VIEWER_PASSCODE` and `ROOMS` are read from configuration (environment variables or user-secrets) into `PurpleumeOptions`.
2. **Sign-in.** `POST /api/login` stands in for ASP.NET Core Identity or your identity provider: the host passcode gives the role `host`, the viewer passcode `viewer`. It signs in with the cookie scheme, with the claims `NameIdentifier` (an identity `user-<random>` made once), `Name` and `Role`. The cookie answers 401 and 403 instead of redirecting.
3. **The policy.** The token endpoint has `RequireAuthorization("RoomMember")`. The policy's handler reads the room from the route and checks the user's role and the room list (`RoomTokens.MayEnter`); anything else is 403. In your application, this handler loads the user's membership from your database.
4. **Signing.** `RoomTokens.MintFor` builds the claims (identity, name, room, region `global`, ten minutes, the role's grants) and `PurpleumeToken.SignClaims` signs them: the key id and the Ed25519 seed are derived from the secret with HMAC-SHA256, the header and payload JSON are written member by member, and BouncyCastle signs, because .NET has no Ed25519 of its own. No request goes to purpleUMe.
5. **Grants per role.** Hosts: publish, subscribe, camera, microphone and screen. Viewers: `publish: false`, `sources: []`. Both `message: false`, because the page has no chat. Every field is written out, because anything left out is allowed.
6. **getToken.** The page passes `getToken` to `Room.connect`, so the SDK posts to the same endpoint when it reconnects. The cookie keeps the identity the same.

The other way to get a token without an SDK is `POST https://api.purpleume.com/v1/tokens` with the API key as Bearer ([REST API](https://purpleume.com/docs/api/)); register an `HttpClient` with `AddHttpClient` for it. Local signing needs no network round trip per token.

## Before you go live

- **Your sign-in.** Replace `/api/login` and the passcodes with your authentication, and make `RoomMemberHandler` look up the user's membership. Use your user id as the identity.
- **Data protection keys.** The cookie is encrypted with ASP.NET Core's data protection keys. In a container they live in memory, so a restart signs everybody out and several instances cannot read each other's cookies. Persist the keys (`AddDataProtection().PersistKeysTo...`) before you run more than one instance.
- **Proxies.** Set `TRUST_PROXY=1` only behind a proxy that writes `X-Forwarded-For` and `X-Forwarded-Proto` itself, as Render's and Railway's do; then the cookie is marked `Secure`.
- **Rate limits.** Add `AddRateLimiter` with a per-user and per-IP policy on the login and token endpoints, and set a spending limit in the dashboard.
- **The signer.** `PurpleumeToken.cs` must keep producing the vectors in `TokenEndpoint.Tests/testdata/` byte for byte; the tests check it. Run them after any change to it.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more) on the server` | Set both with `dotnet user-secrets` or as environment variables, and restart |
| `wrong passcode` | Type `HOST_PASSCODE` or `VIEWER_PASSCODE` exactly |
| `token: HTTP 401` | Sign in again: the cookie is missing, expired (8 hours) or was encrypted with keys of an earlier run |
| `token: HTTP 403` | The room is not in `ROOMS` |
| `unauthorized` when joining | Check that the secret is complete and that the key has not been revoked; run the tests to check the signer |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |

## Test

```sh
dotnet test
```

checks the signer against the test vectors of the purpleUMe SDKs (key material, seed, public key, header, payload and the whole token, byte for byte), then the endpoints in memory: sign-in, the room policy, the identity and grants in the token, sign-out. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [rooms and tokens](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/), [browser SDK](https://purpleume.com/docs/web-sdk/).

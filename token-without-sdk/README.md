# Connection tokens without an SDK: curl, and local signing in six languages

A connection token is an Ed25519-signed JWT. You can get one from `POST /v1/tokens` with any HTTP client, or sign it yourself. This folder does both: a curl script for the REST call, and the local signing written out step by step in Node, Python, Go, PHP, Ruby and C#, without a purpleUMe SDK. Each language has tests that sign the claims of the SDK test vectors and expect the SDK's token, byte for byte, and a small token server with `POST /token` and `GET /healthz`.

Minting a token is free: minutes are counted only while someone is in a room with it. See [pricing](https://purpleume.com/pricing/).

Node.js, Python, Go and PHP have [server SDKs](https://purpleume.com/docs/server-sdks/) that sign tokens for you. Use this folder for the other languages, or to see what those SDKs do.

| File | What it does |
| --- | --- |
| [`curl/mint-token.sh`](curl/mint-token.sh) | `POST /v1/tokens` with curl: room, identity, host or viewer, prints the token |
| [`curl/two-tokens.sh`](curl/two-tokens.sh) | A host token and a viewer token for the same room |
| [`page/`](page/) | A test page: paste a token, see its room, identity and grants, and join |
| [`node/token.mjs`](node/token.mjs) | Local signing with `node:crypto` |
| [`python/purpleume_token.py`](python/purpleume_token.py) | Local signing with `cryptography` |
| [`go/token.go`](go/token.go) | Local signing with the standard library (`crypto/ed25519`, `crypto/hmac`) |
| [`php/token.php`](php/token.php) | Local signing with the `sodium` extension |
| [`ruby/token.rb`](ruby/token.rb) | Local signing with Ruby's `openssl` (OpenSSL 3) |
| [`csharp/TokenServer/PurpleumeToken.cs`](csharp/TokenServer/PurpleumeToken.cs) | Local signing with .NET and [BouncyCastle](https://www.nuget.org/packages/BouncyCastle.Cryptography) 2.6.2 for Ed25519 |
| `*/issue.*`, `csharp/TokenServer/Issue.cs` | What `POST /token` answers: checks the passcode and the room, picks the identity, signs |
| `*/server.*`, `go/main.go`, `csharp/TokenServer/Program.cs` | The token server of each language |
| [`testdata/`](testdata/) | The token test vectors of the purpleUMe SDKs (Apache-2.0, like this repository) |
| [`Dockerfile`](Dockerfile) | The Go token server on a distroless image |
| [`ci.sh`](ci.sh) | Every test of this folder, then the Docker image |

## Run it

You need a purpleUMe account. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.

```sh
git clone https://github.com/purple-computer/purpleume-examples.git
cd purpleume-examples/token-without-sdk
```

### A token from curl

You need curl and [jq](https://jqlang.org/). Put the secret in an environment variable without typing it on the command line, for example with `read -s`, so it stays out of your shell history:

```sh
read -rs PURPLEUME_API_SECRET && export PURPLEUME_API_SECRET
bash curl/two-tokens.sh my-room
```

The script prints a host token and a viewer token for `my-room`, each valid for ten minutes. Then:

1. Serve the test page on your computer, for example with `python3 -m http.server 8000 --directory page`, and open http://localhost:8000 in two tabs.
2. Paste the host token in one tab and the viewer token in the other, and click **Join** in both. The host publishes the camera and the microphone; the viewer only watches. Use headphones or mute the speakers, or the tabs will feed back.

`bash curl/mint-token.sh <room> <identity> [host|viewer]` mints one token. The token is the whole credential for its ten minutes: do not paste a host token into a ticket or a chat.

### A token server in your language

Each server reads `PURPLEUME_API_SECRET`, `ROOM_PASSCODE` (at least 12 characters) and `PORT` (8080 when empty) from the environment, and answers:

- `GET /healthz`: 200.
- `POST /token` with `{"room": "my-room", "passcode": "..."}`: 200 with `{"token", "identity", "room"}`, a token for ten minutes with an identity the server picks (`guest-` and 8 hex digits). A wrong passcode is 401.

Copy `.env.example` to `.env`, fill it in, load it into your shell (`set -a; . ./.env; set +a`), and start one of them:

| Language | Needs | Start |
| --- | --- | --- |
| Node.js | Node.js 20 or later | `cd node && npm start` |
| Python | Python 3.9 or later | `cd python && pip install -r requirements.txt && python server.py` |
| Go | Go 1.24 or later | `cd go && go run .` |
| PHP | PHP 8.1 or later with `sodium` | `cd php && php -S 0.0.0.0:${PORT:-8080} server.php` |
| Ruby | Ruby 3.1 or later, built with OpenSSL 3 | `cd ruby && ruby server.rb` |
| C# | .NET 8 SDK | `cd csharp && dotnet run --project TokenServer` |

Then ask for a token and paste it into the test page:

```sh
curl -s -X POST http://localhost:8080/token -d '{"room":"my-room","passcode":"<your ROOM_PASSCODE>"}'
```

The image of the Go server:

```sh
docker build -t token-server .
docker run --rm -p 8080:8080 --env-file .env token-server
```

## How it works

### POST /v1/tokens

`POST https://api.purpleume.com/v1/tokens` with `Authorization: Bearer <API key secret>` and a JSON body:

```json
{ "room": "my-room", "identity": "host-1", "ttl": 600, "grants": { "publish": false } }
```

`room` and `identity` are required. `ttl` is 60 to 86400 seconds (3600 when left out). The optional members are `region`, `name`, `metadata`, `grants`, `moderation`, `maxResolution` and `moderationMode`; see the [REST API reference](https://purpleume.com/docs/api/). The answer is `201` with `token`, `expiresAt`, `region` and `rtcUrl`. Errors are `{"error": {"code", "message"}}`, for example `401 unauthorized` for a wrong or revoked key, `403 plan_resolution_limit` for a `maxResolution` above the plan, and `429 rate_limited`.

The script builds the body with `jq`, so that no room name can break the JSON, and gives curl the `Authorization` header on standard input (`-H @-`), so the secret does not appear in the process list.

### Local signing

Every language follows the same four steps, in the same order, as [`node/token.mjs`](node/token.mjs):

1. **Key id.** The secret is `pum_sk_<26 characters>_<43 characters>`. The key id is `key_` followed by the 26 characters. It goes in the header as `kid` and in the claims as `iss`.
2. **Signing key.** `HMAC-SHA256(key = secret, message = "rtc-token-v1")`, then `HMAC-SHA256(key = that result, message = "rtc-token-ed25519-v1")`. These 32 bytes are the Ed25519 seed (RFC 8032). purpleUMe's media servers hold only the public key of it.
3. **JSON.** The header is exactly `{"alg":"EdDSA","typ":"JWT","kid":"key_..."}`. The claims are compact JSON with the members in this order, the optional ones only when they are set: `iss`, `aud` (`"rtc"`), `sub` (the identity), `jti` (a unique id), `iat`, `nbf`, `exp` (Unix seconds), `room`, `region` (`"global"`), `name`, `metadata`, `grants` (`publish`, `subscribe`, `sources`, `message`, in that order), `moderation`, `maxResolution`, `moderationMode`. Strings keep non-ASCII characters and `< > & /` as they are, use `\" \\ \b \t \n \f \r`, and write other control characters, U+2028 and U+2029 as a backslash, `u` and 4 lowercase hex digits. An empty `sources` list is kept: it means nothing may be published.
4. **Signature.** `base64url(header) + "." + base64url(claims)`, without padding, signed with Ed25519; the base64url signature is the third part.

The JSON is written by hand in every language rather than with the language's JSON library: libraries differ in member order and in how they escape, and the token must be byte for byte what the SDKs make. The servers check the room name and the ttl the same way the SDKs do; `jti` is 16 random bytes in hex.

`POST /token` is where your application decides who may join which room. Here the passcode stands for your sign-in, the room comes from the request, and the server picks the identity, so nobody can choose to join as someone else.

## Before you go live

- **Who gets a token.** Replace the passcode with your own sign-in, and decide the room and the identity from your data. Whoever holds a token can join that room as that identity until it expires.
- **The secret.** It belongs on your server and in your own shell only: never in a page, an app, a URL or a log. The page in `page/` takes tokens, never the secret.
- **Lifetimes.** Keep tokens short: these servers give ten minutes. A participant who is already in the room stays when the token expires; joining again needs a new token.
- **Rate limits.** `POST /v1/tokens` is limited per API key. Local signing makes no network call.
- **The test page** loads `@purpleume/rtc` from the jsDelivr CDN with an integrity hash. In your application, serve it from your own server or bundle it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)` | Load the complete secret into the environment of the script or the server |
| `Set ROOM_PASSCODE to at least 12 characters` | Choose a longer passcode in `.env` and load it again |
| `POST /v1/tokens answered 401` | Check that the secret is complete and that the key has not been revoked |
| `POST /v1/tokens answered 403: plan_resolution_limit` | The `maxResolution` is above your plan: 1080p needs the Business plan |
| `Wrong passcode` | The passcode in the request is not `ROOM_PASSCODE` |
| The page says `unauthorized` at Join | Run the tests of that language: a token that differs from the vectors by one byte is refused |
| The page says `token_expired` | Mint a new token: these last ten minutes |
| `device_permission_denied` | Allow the camera and microphone for `localhost` in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bash ci.sh
```

runs every test of this folder: the curl scripts' syntax, the tests of each language against `testdata/` (the key id, the derived keys, the header, the claims JSON and the token of each vector, then minting and `POST /token`: wrong passcode, bad room, identity chosen by the server), then builds the Docker image and checks `GET /healthz`. `SKIP_DOCKER=1 bash ci.sh` skips the image. One language at a time:

| Language | Command |
| --- | --- |
| Node.js | `cd node && npm test` |
| Python | `cd python && pip install -r requirements.txt && python -m unittest -v` |
| Go | `cd go && go vet ./... && go test ./...` |
| PHP | `php php/tests/run.php` |
| Ruby | `ruby ruby/test/token_test.rb` |
| C# | `dotnet test csharp/TokenServer.Tests` |

More: [documentation](https://purpleume.com/docs/), [concepts: tokens and grants](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/), [server SDKs](https://purpleume.com/docs/server-sdks/).

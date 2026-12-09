# Interview rooms with the REST API, in C# (ASP.NET Core)

An interview platform books a slot, sends links to the candidate and the interviewers, and expects the call to end when the slot does. This ASP.NET Core app handles the room side with minimal APIs and a typed `HttpClient` for the purpleUMe REST API: each role gets a token with its own grants from `POST /v1/tokens`, the lead interviewer sees who is in the room and removes an extra person, and a `BackgroundService` closes the room ten minutes after the slot. There is no purpleUMe SDK for .NET, so [`PurpleumeClient.cs`](InterviewRooms/PurpleumeClient.cs) writes the four calls out. The page uses the browser SDK from a CDN.

**On the Pro plan, the free allowance and the beta credit cover about 460 one-hour interviews with three people a month during the beta** (720p, video not moderated), and the free allowance alone about 230 after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`InterviewRooms/PurpleumeClient.cs`](InterviewRooms/PurpleumeClient.cs) | The typed client: `POST /v1/tokens`, list participants (every page), remove with `?ban=true`, close a room; error answers become `PurpleumeApiException` with the API's code |
| [`InterviewRooms/Program.cs`](InterviewRooms/Program.cs) | The minimal APIs: book a slot, a token for a link inside the slot, the lead interviewer's list and **Remove**, `/healthz`, the page; a rate limit per address |
| [`InterviewRooms/Interviews.cs`](InterviewRooms/Interviews.cs) | Roles and their grants, the interviews (in memory), the signed links and seats |
| [`InterviewRooms/RoomCloser.cs`](InterviewRooms/RoomCloser.cs) | The `BackgroundService` that closes rooms whose slot ended more than ten minutes ago |
| [`InterviewRooms/wwwroot/index.html`](InterviewRooms/wwwroot/index.html) | The page: book a slot, or join with a link, share the screen, and the lead interviewer's list |
| [`InterviewRooms.Tests/`](InterviewRooms.Tests/) | xUnit tests of the whole app in memory, with a stand-in for the REST API |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container, and the settings for Render and Railway |

## Run it

You need the [.NET 8 SDK](https://dotnet.microsoft.com/download) or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the app with the secret and a recruiter passcode of 12 or more characters in the environment:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/rest-csharp
   cp .env.example .env      # then fill in the values
   set -a; . ./.env; set +a  # PowerShell: $env:PURPLEUME_API_SECRET = "pum_sk_..."; $env:RECRUITER_PASSCODE = "..."
   dotnet run --project InterviewRooms
   ```

3. Open http://localhost:8080, type the passcode and click **Book an interview now**. The page shows four links: lead, interviewer, candidate and observer.
4. Open the lead link in one window and the candidate link in a private window, type a name in each and click **Join**. The lead sees "(the candidate) has joined" and the list of people in the room, with **Remove** next to each. Use headphones or mute the speakers, or the windows will feed back.

### On Render or Railway

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `rest-csharp/render.yaml`; Render asks for the two values, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. On Railway, create a service from the repository with the root directory `rest-csharp`, and add `PURPLEUME_API_SECRET` and `RECRUITER_PASSCODE` as variables; [`railway.json`](railway.json) selects the Dockerfile and the health check.

## How it works

1. **The typed client.** `AddHttpClient<PurpleumeClient>` sets the base address, the `Authorization: Bearer` header with the API key secret and a 15-second timeout once; the client methods send JSON with `System.Text.Json` and turn the API's error body, `{"error": {"code", "message", "requestId"}}`, into a `PurpleumeApiException`.
2. **A room per interview.** Booking creates `interview-<id>`. Nothing is created at purpleUMe: the room starts when the first person joins with a token for that name, and ends when the last one leaves or the server closes it.
3. **Links.** Each link is `<id>.<role>.<HMAC>`, signed with a key derived from the API key secret, and goes after `#i=`, which the browser sends to no server. A candidate cannot turn their link into the lead's.
4. **Tokens by role.** `POST /interviews/{id}/token` checks the link and the time (from 10 minutes before the slot to 10 minutes after it), then calls `POST /v1/tokens` with the room, a new identity such as `candidate-<uuid>`, the name, a 10-minute ttl and the role's grants: interviewers and the candidate publish the camera, microphone and screen (for a coding exercise); the observer gets `publish: false`. The answer also carries a "seat", so when the SDK reconnects and calls `getToken`, it comes back as the same identity.
5. **The lead interviewer.** `POST /interviews/{id}/participants` lists `GET /v1/rooms/{room}/participants`, following `nextCursor`, for the lead link only. **Remove** calls `DELETE /v1/rooms/{room}/participants/{identity}?ban=true`: the person is disconnected (`kicked`) and that identity cannot join the room again until its token expires.
6. **Closing the room.** `RoomCloser` runs once a minute. For every interview whose slot ended more than ten minutes ago, it calls `DELETE /v1/rooms/{room}`, which disconnects everybody (`room_closed`), and marks the interview closed; `404` means the room was already empty. A failed call is tried again on the next pass.
7. **The page.** It joins with `Room.connect(token, { getToken })`, publishes the camera and microphone unless the role is observer, shows a tile per participant, and tells the interviewers when a `candidate-` identity joins (`participantJoined`).

## Before you go live

- **Sign-in.** `RECRUITER_PASSCODE` stands in for your recruiters' sign-in, and the links for your candidates' and interviewers'. Check your own users in `POST /interviews` and the token route, and give each interviewer a link of their own.
- **Interviews in a database.** `InterviewStore` keeps the slots in memory: a restart loses them, and `RoomCloser` no longer knows those rooms. Keep the interviews in your database, and run one instance of the closer (or make closing idempotent across instances, which `DELETE` already is).
- **The ban lasts as long as the token.** A removed identity can join again once its token expires (10 minutes here), and anyone with the same link gets a new identity. If someone must stay out, also stop minting tokens for their link.
- **Retries.** Only listing is safe to repeat blindly. Retrying `POST /v1/tokens` mints a second token, which is harmless; do not add automatic retries to `DELETE` calls without thinking about which room they close.
- **Room size.** Your plan limits the people in one room (Free 10, Pro 25, Business 100).
- **The secret.** Keep it in the platform's environment or a key vault, never in `appsettings.json`, the image or the page.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set RECRUITER_PASSCODE` in the log | Set the variables in the environment of the process and restart |
| `wrong passcode` | Type the value of `RECRUITER_PASSCODE` |
| `link: not an interview of this server` | The link was changed, the server restarted (interviews are in memory), or the API key secret changed |
| `the interview opens at ...` or `the interview has ended` | Links work from 10 minutes before the slot until 10 minutes after it |
| `purpleUMe answered unauthorized` | The secret is incomplete or the key was revoked; the log has the `requestId` |
| `Left the interview: kicked` | The lead interviewer removed you, or the room was closed after the slot |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
dotnet test
```

runs the tests of the signed links and seats, and of the whole app with `WebApplicationFactory` and a stand-in for the REST API: booking with and without the passcode, the `POST /v1/tokens` request (Bearer, room, ttl, grants per role), seats, forged links, the time window, the lead's list and **Remove** with `?ban=true`, API errors, and `RoomCloser` closing a room after the slot exactly once. No request goes to purpleUMe.

More: [REST API](https://purpleume.com/docs/api/), [concepts](https://purpleume.com/docs/concepts/), [browser SDK](https://purpleume.com/docs/web-sdk/).

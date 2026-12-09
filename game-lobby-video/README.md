# Video chat in a game lobby, in React

Players in a pre-match lobby see each other in small tiles while they pick a character and press **Ready**. The host starts the match, the server splits the players into two teams, and every player leaves the lobby for an audio-only voice room of their team. A player can mute someone for themselves or report them; the host's report removes the player and keeps them out. Built with Vite, React and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=game-lobby-video&project-name=game-lobby-video&repository-name=game-lobby-video&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and the files in `api/` run as functions.

| File | What it does |
| --- | --- |
| [`src/LobbyScreen.tsx`](src/LobbyScreen.tsx) | The lobby: a tile per player, picks and Ready as room messages, the match from the server, mute for me, report and remove |
| [`src/TeamScreen.tsx`](src/TeamScreen.tsx) | The match: the team's voice room, audio only |
| [`src/lobby.ts`](src/lobby.ts) | The lobby's messages as plain functions: checking what arrives, when the host may start, which message is the server's |
| [`src/App.tsx`](src/App.tsx) | Create or enter a lobby, and the switch from the lobby room to the team room |
| [`api/lobby.js`](api/lobby.js) | `POST /api/lobby`: a new lobby, its signed code and the host key |
| [`api/token.js`](api/token.js) | `POST /api/token`: the lobby token (camera, microphone, messages, 720p) |
| [`api/start.js`](api/start.js) | `POST /api/start`: lists the lobby with the REST API, splits the teams, signs the match and posts it into the lobby with `rooms.sendMessage` |
| [`api/team-token.js`](api/team-token.js) | `POST /api/team-token`: the team's voice token (microphone only, `maxResolution: 'audio'`) |
| [`api/report.js`](api/report.js) | `POST /api/report`: records a player's report; the host's removes the player with `participants.remove(..., { ban: true })` |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/game-lobby-video
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 and click **Create a lobby**: this window is the host. Enter with a name, and open the lobby link in two private windows (or other browsers) to enter as more players. Use headphones or mute the speakers.
5. In every window pick a character and press **Ready**. The host's **Start the match** turns on when everyone is ready; press it, and each window moves to the voice room of its team.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the functions without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `game-lobby-video/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Lobby code and host key.** `api/lobby.js` picks a room name (`lobby-` and 8 hex digits) and signs it; the code goes after `#lobby=` in the link. The host key, an HMAC only the server can make, goes to the creator and stays in their `sessionStorage`. `api/token.js` mints a lobby token only for the room in a valid code, with a "seat" that brings the same player back when the SDK reconnects.
2. **One room, held once.** `RoomProvider` sits at the top of the lobby screen and every tile reads `useParticipants()`. In development React's StrictMode mounts twice, and the provider owns the connection, so a player never joins twice. It connects with `adaptiveStream: true`, so small tiles receive small layers of each camera.
3. **Camera optional.** The camera can be turned off with `toggle()`, which unpublishes it; the tile then shows the player's character. Voice goes on.
4. **Picks and Ready.** Each player owns their entry, `{ character, ready }`, and sends it whole on the `lobby` topic whenever it changes. A newcomer sends `{"t":"hello"}` when messages open, and everyone answers with their own entry, addressed to the newcomer with `to`. Entries from other browsers are checked: unknown characters are dropped, and Ready without a character is not ready.
5. **The server starts the match.** Only the host key opens `api/start.js`. It asks purpleUMe who is in the lobby (`participants.listAll`, earliest join first), so a page cannot add or hide players, splits them into two teams taking turns, and signs `{ lobby, id, a, b }`. It posts the signed match into the lobby with `rooms.sendMessage` on the `match` topic. A message from the REST API arrives without a sender, and the page accepts the match only from such a message.
6. **Team voice.** Each page shows the signed match to `api/team-token.js`, which finds the player's team and mints a token for `<lobby>-<match>-a` or `-b` with the microphone only and `maxResolution: 'audio'`. The room then carries no video at all, and the match keeps the bandwidth. The page swaps `RoomProvider` with a new `key`, which leaves the lobby and joins the team room.
7. **Mute for me.** Every remote player's voice plays on its own `AudioTrack`, so **Mute for me** silences one player in one browser and nobody else.
8. **Report and remove.** A player's **Report** posts to `api/report.js`, which writes the report to the log for your review. The host's button reads **Remove**: the server calls `participants.remove(lobby, identity, { ban: true })`, the player's page ends with `kicked`, and `api/token.js` refuses that seat a new token.

## Before you go live

- **Players and lobbies.** Here anyone can create a lobby and anyone with the link can enter it. Take players from your game's sign-in, create lobbies in your matchmaking, and check in `api/token.js` that the player belongs to the lobby; the identity should be your player id, so a ban follows the account.
- **Bans.** purpleUMe's ban holds until the player's current tokens expire (10 minutes here). The list that stops `api/token.js` from giving them a new one is kept in memory; store it in your database, since on Vercel each instance has its own memory.
- **Reports.** They go to the log. Store them where your moderators look, with the reporter and the time.
- **Moderation.** For lobbies where players do not know each other, turn on moderation for the project in the dashboard and choose the action `blur`: `VideoTrack` blurs flagged video. Moderation checks camera video; voice is handled by mute, report and ban.
- **Lobby size.** Your plan limits the people in one room (Free 10, Pro 25, Business 100). Limit lobbies in your matchmaking below that.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `code: not a lobby of this server` | The link was cut off, or the server's API key secret changed |
| **Start the match** stays off | Every player in the lobby must pick a character and press Ready; at least two players |
| `only the host starts the match` | Start from the window that created the lobby; the host key is in that tab's `sessionStorage` |
| `a match needs two players or more` | The server saw fewer than two players in the lobby |
| `you were removed from this lobby` | The host removed this player |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the functions (lobby codes and seats, the grants and `maxResolution` of both tokens, starting only as host with two players or more, the teams and the server message, forged matches, reports and bans) with a fake REST client, and of the lobby messages (picks, Ready, when the host may start, the match only from the server). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [messages](https://purpleume.com/docs/messages/), [React SDK](https://purpleume.com/docs/react-sdk/), [REST API](https://purpleume.com/docs/api/).

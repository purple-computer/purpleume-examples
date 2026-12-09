# Live audio rooms (SvelteKit)

The audio rooms example ([Next.js](../audio-rooms-nextjs/), [Nuxt](../audio-rooms-nuxt/)) written as a SvelteKit application. A host opens a room on a topic, a few people speak, and everyone else listens. Listeners raise a hand; the host invites them to speak, mutes a speaker, moves a speaker back to the audience, removes someone, or ends the room for everyone. A `+server.ts` endpoint mints the tokens with [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server), the host's buttons are form actions that call the REST API, and a class with Svelte 5 runes holds the room with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc).

**On the Pro plan, the free allowance and the beta credit cover about 260 one-hour rooms of 25 people a month during the beta**, and the free allowance alone about 130 after it. The rooms carry no video (`maxResolution: 'audio'` in every token), so every minute is billed at the audio-only rate. Every listener is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=audio-rooms-sveltekit&project-name=audio-rooms-sveltekit&repository-name=audio-rooms-sveltekit&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the rooms and the roles, and asks for one value: your API key secret. Vercel sets `VERCEL=1` while it builds, and [`vite.config.ts`](vite.config.ts) picks `adapter-vercel` then; everywhere else the app builds with `adapter-node` into a Node.js server.

| File | What it does |
| --- | --- |
| [`src/lib/server/tokens.ts`](src/lib/server/tokens.ts) | The token by role: listeners `publish: false`, the host and speakers the microphone only, `maxResolution: 'audio'` |
| [`src/routes/rooms/[id]/token/+server.ts`](src/routes/rooms/%5Bid%5D/token/+server.ts) | `POST /rooms/<id>/token`: reads the visitor's role in the room from the store and mints the token; refuses people the host removed |
| [`src/routes/rooms/[id]/+page.server.ts`](src/routes/rooms/%5Bid%5D/+page.server.ts) | The room's `load`, and the host's form actions (`?/invite`, `?/mute`, `?/unmute`, `?/audience`, `?/remove`, `?/end`), each checking that the visitor is the room's host |
| [`src/lib/server/rooms.ts`](src/lib/server/rooms.ts) | What those actions do with the REST API: the invitation as a server message, mute, back to the audience, remove with a ban, close the room |
| [`src/lib/audio-room.svelte.ts`](src/lib/audio-room.svelte.ts) | The room in the browser as runes: `Room.connect` with `getToken`, raised hands, rejoining after an invitation, who is talking |
| [`src/lib/components/AudioRoom.svelte`](src/lib/components/AudioRoom.svelte), [`SpeakerTile.svelte`](src/lib/components/SpeakerTile.svelte) | The stage, the raised hands and the audience; the host's buttons are small forms with `use:enhance` |
| [`src/routes/+page.server.ts`](src/routes/+page.server.ts), [`+page.svelte`](src/routes/+page.svelte) | The rooms list, rendered on the server, and the form actions that choose a name and open a room |
| [`src/hooks.server.ts`](src/hooks.server.ts), [`src/lib/server/app.ts`](src/lib/server/app.ts) | The visitor from the cookies in `event.locals.me`; the secret from `$app/env/private`, the store, the request limits |
| [`src/lib/server/memory-store.ts`](src/lib/server/memory-store.ts), [`redis-store.ts`](src/lib/server/redis-store.ts) | Rooms, roles and removals: in memory in one server process, in Redis on Vercel |
| [`src/env.ts`](src/env.ts) | Declares the private variables, read when the server starts |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The `adapter-node` server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.17 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/audio-rooms-sveltekit
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:5173, enter a name and a topic, and press **Open a room**. You are the host, and your microphone is on.
5. In a private window (or another browser), open http://localhost:5173, enter another name and pick the room from the list. You listen. Press **Raise hand**; in the host's window, press **Invite to speak**. The listener's page joins again as a speaker and turns the microphone on.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person.

On your computer the rooms are kept in memory, so they are gone when the server restarts. Nothing else is needed. `npm run build` writes the Node.js server to `build/`; to run it with `npm start`, also set `ORIGIN=http://localhost:3000` in `.env`, or `adapter-node` refuses the forms as cross-site submissions.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `audio-rooms-sveltekit/render.yaml`. Render asks for the values, builds the [`Dockerfile`](Dockerfile) (the server runs as user `node` on `$PORT`, 8080 by default) and checks `GET /healthz`. One instance keeps the rooms in memory; to run more, set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

## How it works

1. **Opening a room.** The `create` form action keeps the topic and the host's identity in the store, makes the room name from the topic and a random part, and redirects to `/rooms/<id>`. Nothing is created on purpleUMe: the room starts there when the host joins with a token for that name, and ends when the last person leaves.
2. **Who you are.** The `name` form action keeps a random id and the name in HTTP-only cookies. `hooks.server.ts` turns them into `event.locals.me` on every request; the identity in the room is an HMAC of the cookie's id, so nobody can act as someone else by copying an identity they see in the room.
3. **Roles in the token.** `POST /rooms/<id>/token` reads the role from the store: the room's creator is the host, people the host invited are speakers, everyone else listens. Listeners get `publish: false`; the host and speakers get `sources: ['microphone']`. Every token has `maxResolution: 'audio'` and the `message` grant, and the role in its metadata, so every page can tell who is on stage. A listener who edits the page still gets a listener token.
4. **Raised hands.** A listener's **Raise hand** sends `room.sendMessage('up', { topic: 'hand', to: host })`. Only the host's page receives it. Right after joining the messages can still be connecting (`not_connected`), so the page tries once more after a moment.
5. **The invitation.** The host's **Invite** posts the form `?/invite`, which checks that the caller is the host, records the promotion, and sends a message with `rooms.sendMessage(room, { topic: 'invite', to: [identity] })`. A message from the REST API arrives without `from`, and the page accepts `invite` only without it, so a listener cannot invite another listener. The invited page asks for a new token (now a speaker's), leaves, joins again and calls `publishMicrophone()`.
6. **Mute.** **Mute** calls `participants.mute(room, identity, { muted: true, sources: ['microphone'] })`. A mute from the server holds until the room closes, even if the speaker joins again, and only the server lifts it: the speaker's own Unmute is refused with `forbidden`, and the host's **Unmute** sends `muted: false`.
7. **Back to the audience.** **To audience** records the listener role and removes the speaker without a ban. Their page sees `disconnected` with `kicked`, asks the token endpoint again and rejoins as a listener.
8. **Remove.** **Remove** records the removal, then calls `participants.remove(room, identity, { ban: true })`. The page asks for a token again and is refused, so it stays out; the ban covers the token it already had.
9. **End.** **End room** closes the room with `rooms.close(room)`: purpleUMe disconnects everyone (`room_closed`), and the room leaves the list.
10. **Who is talking.** The Web SDK hands out each track's `mediaStreamTrack`; the page measures the level of each microphone with Web Audio and highlights the speakers who are talking.

The SDK's `Room` changes in place, so `AudioRoomClient` keeps it in a plain private field, never in `$state`, and counts its events in a `$state` counter that the `view` `$derived` reads; Svelte never wraps the SDK's objects in proxies. The page renders the topic on the server, and the client starts in `onMount`, which runs in the browser only; its cleanup leaves the room when you navigate away. The host's buttons use `use:enhance` with their own callback, so a host action does not reload the page or touch the call.

## Before you go live

- **Your sign-in.** Here a name in a cookie is the whole sign-in, and whoever opens a room hosts it. Replace `session()` and `startSession()` in [`src/lib/server/app.ts`](src/lib/server/app.ts) with your own sign-in; the identity in the token is your user id.
- **Room size.** Every listener is a participant: 10 per room on the Free plan, 25 on Pro, 100 on Business. The next person is refused with `limit_exceeded`. Choose the plan for the audience you expect.
- **Raised hands are not stored.** They live in the host's page. If the host reloads, listeners raise their hands again.
- **Removals last as long as the room.** The store forgets a room 12 hours after it opened, or when the host ends it. Keep removals in your database if they must outlast the room.
- **Spending limit.** Set a spending limit in the dashboard.
- **IP addresses.** On Vercel and Render the visitor's address comes from the platform's `X-Forwarded-For`. Behind your own proxy, make sure it sets that header and that clients cannot set it themselves.
- **The secret.** Keep `PURPLEUME_API_SECRET` private in [`src/env.ts`](src/env.ts). Do not mark it `public`, and do not use `$app/env/public` for it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `Add an Upstash Redis database` | On Vercel the rooms need Redis: add Upstash under Storage in the project, and deploy again |
| `Cross-site POST form submissions are forbidden` | On `npm start`, set `ORIGIN=http://localhost:3000`. Behind your own proxy, set `ORIGIN` to the public address |
| No sound | Press **Play sound**: some browsers play nothing until you click on the page |
| `The host is not in the room right now.` | A raised hand goes to the host only; wait for the host to join |
| `The host muted your microphone.` | Only the host can unmute it |
| `the host removed you from this room` | The host removed you; it lasts until the room ends |
| `limit_exceeded` (`room_participants`) when joining | The room reached your plan's size; wait for someone to leave, or move to a larger plan |
| `forbidden` with `room_resolution_mismatch` | A token for this room without `maxResolution: 'audio'` joined first. Give every token of a room the same value |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the tokens (grants by role, `maxResolution: 'audio'`), of the store (roles, promotions, removals, the rooms list, the request limits), of the host's actions with a stand-in for purpleUMe's REST API (the invitation to one identity, mute and unmute, back to the audience without a ban, remove with a ban, close), and of the form actions, the loads, the hook and the token endpoint called the way SvelteKit calls them (no name, unknown rooms, only the host may act, the HTTP-only cookies). They need no purpleUMe account. `npm run typecheck` runs `svelte-check`.

More: [documentation](https://purpleume.com/docs/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).

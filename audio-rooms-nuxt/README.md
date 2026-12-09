# Live audio rooms (Nuxt)

Audio rooms in the browser: a host opens a room on a topic, a few people speak, and everyone else listens. Listeners raise a hand; the host invites them to speak, mutes a speaker, moves a speaker back to the audience, removes someone, or ends the room for everyone. Built with Nuxt: Nitro server routes mint the tokens with [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server), and a Vue composable holds the room with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc).

**On the Pro plan, the free allowance and the beta credit cover about 260 one-hour rooms of 25 people a month during the beta**, and the free allowance alone about 130 after it. The rooms carry no video (`maxResolution: 'audio'` in every token), so every minute is billed at the audio-only rate. Every listener is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=audio-rooms-nuxt&project-name=audio-rooms-nuxt&repository-name=audio-rooms-nuxt&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the rooms and the roles, and asks for one value: your API key secret.

| File | What it does |
| --- | --- |
| [`server/lib/tokens.ts`](server/lib/tokens.ts) | The token by role: listeners `publish: false`, the host and speakers the microphone only, `maxResolution: 'audio'` |
| [`server/api/rooms/[id]/token.post.ts`](server/api/rooms/%5Bid%5D/token.post.ts) | Reads the visitor's role in the room from the store and mints the token; refuses people the host removed |
| [`server/lib/rooms.ts`](server/lib/rooms.ts) | The host's actions with the REST API: the invitation as a server message, mute, back to the audience, remove with a ban, close the room |
| [`server/api/rooms/[id]/`](server/api/rooms/%5Bid%5D/) | One route per host action, each checking that the visitor is the room's host |
| [`app/composables/useAudioRoom.ts`](app/composables/useAudioRoom.ts) | `Room.connect` with `getToken`, raised hands, rejoining after an invitation, the host's controls, who is talking |
| [`app/components/AudioRoom.client.vue`](app/components/AudioRoom.client.vue), [`SpeakerTile.vue`](app/components/SpeakerTile.vue) | The stage, the raised hands and the audience; rendered in the browser only |
| [`app/pages/index.vue`](app/pages/index.vue) | The rooms list, rendered on the server with `useFetch`, and the form to open a room |
| [`server/utils/audio-rooms.ts`](server/utils/audio-rooms.ts) | Shared by the routes: the private runtime config, the visitor's cookie, limits |
| [`server/lib/memory-store.ts`](server/lib/memory-store.ts), [`server/lib/redis-store.ts`](server/lib/redis-store.ts) | Rooms, roles and removals: in memory in one server process, in Redis on Vercel |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The Node.js server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.22 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/audio-rooms-nuxt
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, enter a name and a topic, and press **Open a room**. You are the host, and your microphone is on.
5. In a private window (or another browser), open http://localhost:3000, enter another name and pick the room from the list. You listen. Press **Raise hand**; in the host's window, press **Invite to speak**. The listener's page joins again as a speaker and turns the microphone on.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person.

On your computer the rooms are kept in memory, so they are gone when the server restarts. Nothing else is needed.

## How it works

1. **Opening a room.** `POST /api/rooms` keeps the topic and the host's identity in the store, and makes the room name from the topic and a random part. Nothing is created on purpleUMe: the room starts there when the host joins with a token for that name, and ends when the last person leaves.
2. **Roles in the token.** `POST /api/rooms/:id/token` reads the role from the store: the room's creator is the host, people the host invited are speakers, everyone else listens. Listeners get `publish: false`; the host and speakers get `sources: ['microphone']`. Every token has `maxResolution: 'audio'` and the `message` grant, and the role in its metadata, so every page can tell who is on stage. A listener who edits the page still gets a listener token.
3. **Raised hands.** A listener's **Raise hand** sends `room.sendMessage('up', { topic: 'hand', to: host })`. Only the host's page receives it. Right after joining the messages can still be connecting (`not_connected`), so the page tries once more after a moment.
4. **The invitation.** The host's **Invite** posts to `/api/rooms/:id/invite`, which checks that the caller is the host, records the promotion, and sends a message with `rooms.sendMessage(room, { topic: 'invite', to: [identity] })`. A message from the REST API arrives without `from`, and the page accepts `invite` only without it, so a listener cannot invite another listener. The invited page asks for a new token (now a speaker's), leaves, joins again and calls `publishMicrophone()`.
5. **Mute.** **Mute** calls `participants.mute(room, identity, { muted: true, sources: ['microphone'] })`. A mute from the server holds until the room closes, even if the speaker joins again, and only the server lifts it: the speaker's own Unmute is refused with `forbidden`, and the host's **Unmute** sends `muted: false`.
6. **Back to the audience.** **To audience** records the listener role and removes the speaker without a ban. Their page sees `disconnected` with `kicked`, asks the token route again and rejoins as a listener.
7. **Remove.** **Remove** records the removal, then calls `participants.remove(room, identity, { ban: true })`. The page asks for a token again and is refused, so it stays out; the ban covers the token it already had.
8. **End.** **End room** closes the room with `rooms.close(room)`: purpleUMe disconnects everyone (`room_closed`), and the room leaves the list.
9. **Who is talking.** The Web SDK hands out each track's `mediaStreamTrack`; the composable measures the level of each microphone with Web Audio and highlights the speakers who are talking.

The SDK's `Room` changes in place, so the composable keeps it in a `shallowRef` and counts its events in a `version` ref that the template reads; Vue never wraps the SDK's objects in proxies. `AudioRoom.client.vue` is a client-only component inside `<ClientOnly>`: the server renders the rooms list and the topic, and the WebRTC code loads in the browser.

## Deploy it

- **Vercel.** The button above. Nuxt builds for Vercel by itself there, and each request can run in a new instance, so the rooms and the roles must be in Redis: the application refuses to open rooms on Vercel without it.
- **Render, or any container host.** The [`Dockerfile`](Dockerfile) builds the Node.js server and runs it as user `node` on `$PORT` (8080 by default); `GET /healthz` answers 200. On Render: New > Blueprint, pick your copy of this repository, and set the Blueprint path to `audio-rooms-nuxt/render.yaml`. One instance keeps the rooms in memory; to run more, set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

## Before you go live

- **Your sign-in.** Here a name in a cookie is the whole sign-in, and whoever opens a room hosts it. Replace [`session()`](server/utils/audio-rooms.ts) with your own sign-in; the identity in the token is your user id.
- **Room size.** Every listener is a participant: 10 per room on the Free plan, 25 on Pro, 100 on Business. The next person is refused with `limit_exceeded`. Choose the plan for the audience you expect.
- **Raised hands are not stored.** They live in the host's page. If the host reloads, listeners raise their hands again.
- **Removals last as long as the room.** The store forgets a room 12 hours after it opened, or when the host ends it. Keep removals in your database if they must outlast the room.
- **Spending limit.** Set a spending limit in the dashboard.
- **IP addresses.** On Vercel and Render the visitor's address comes from the platform's `X-Forwarded-For`. Behind your own proxy, make sure it sets that header and that clients cannot set it themselves.
- **The secret.** The secret is in the private part of `runtimeConfig` in [`nuxt.config.ts`](nuxt.config.ts), which only server code can read. Do not put it under `public`, and do not give it a name that starts with `NUXT_PUBLIC_`: Nuxt sends those values to the browser.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `Add an Upstash Redis database` | On Vercel the rooms need Redis: add Upstash under Storage in the project, and deploy again |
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

runs the tests of the tokens (grants by role, `maxResolution: 'audio'`), of the store (roles, promotions, removals, the rooms list, the request limits), of the host's actions with a stand-in for purpleUMe's REST API (the invitation to one identity, mute and unmute, back to the audience without a ban, remove with a ban, close), and of the API routes over HTTP on a built copy of the application (no session, unknown rooms, only the host may act). They need no purpleUMe account.

More: [documentation](https://purpleume.com/docs/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).

# Audio rooms in Next.js

Live audio talks in one Next.js App Router project. A host opens a talk with a topic and speaks; people open the link, type a name and listen. A listener raises a hand, the host invites them onto the stage, and they speak until the host moves them back to the audience. The host can mute a speaker and remove or ban a listener. The home page lists the live talks with who is on the stage, and a recap page lists the talks of the last three days. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react), with route handlers, Server Actions and server components. It needs no database.

**On the Pro plan, the free allowance and the beta credit cover about 330 hours of a talk with 20 people a month during the beta** (audio-only rooms), and the free allowance alone about 165 hours after it. Every listener counts as a participant. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=audio-rooms-nextjs&project-name=audio-rooms-nextjs&repository-name=audio-rooms-nextjs&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20host&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Faudio-rooms-nextjs%23run-it)

The button copies this folder to your GitHub account and asks for two values. Live talks and the recap come from the REST API, so nothing is stored. [`render.yaml`](render.yaml) deploys the same app to Render.

| File | What it does |
| --- | --- |
| [`lib/purpleume.ts`](lib/purpleume.ts) | The token by role (audio only), the list of live talks, the recap from the events API, and the host's actions on the REST API |
| [`app/api/talks/[id]/token/route.ts`](app/api/talks/[id]/token/route.ts) | `POST`: the host by cookie, a speaker with an invitation signed for this listener, otherwise a listener |
| [`app/talk/[id]/actions.ts`](app/talk/[id]/actions.ts) | Server Actions of the host: invite to the stage, back to the audience, mute and unmute, remove and ban |
| [`app/talk/[id]/talk.tsx`](app/talk/[id]/talk.tsx) | Client Component: the name form, the stage, the audience, raised hands, the invitation, the host's buttons |
| [`app/page.tsx`](app/page.tsx), [`app/recap/page.tsx`](app/recap/page.tsx) | Server Components: the live talks (`rooms.listAll`, `participants.list`) and the past ones (`events.listAll`) |
| [`lib/talks.ts`](lib/talks.ts) | Talk ids that only this server makes, and the stage invitations (a MAC of the room, the listener and an expiry) |
| [`lib/stage.ts`](lib/stage.ts) | Roles and the topic from the metadata, the stage messages, raised hands, and sending again while messages are still opening |
| [`lib/session.ts`](lib/session.ts) | A stand-in sign-in for the host (passcode, signed cookie) and the listeners' signed cookie |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create `.env.local`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/audio-rooms-nextjs
   npm install
   cp .env.example .env.local
   ```

3. In `.env.local`, put the secret as `PURPLEUME_API_SECRET` and choose a `HOST_PASSCODE` of 12 or more characters.
4. `npm run dev`, open http://localhost:3000, sign in with the passcode, type a topic and press **Start a talk**, then **Open the talk**.
5. Open the talk's address in a private window (or another browser), type a name and press **Listen**. You hear the host. Press **Raise hand**: the host's page lists you with **Invite to stage**. Accept the invitation and you are a speaker.
6. Open http://localhost:3000 in a third window: the talk is listed with the people on the stage. After everyone leaves, it appears on the recap page within a minute or so.

Use headphones or mute the speakers when the windows are on one computer, or they will feed back.

## How it works

1. **Talks without a database.** A talk id is ten random characters and a MAC of them, made with a key derived from your API key secret; the room is `talk-<random part>`. A made-up id is a 404. The host's topic travels in the metadata of the host's token, which every participant and the REST API can read.
2. **One token per role.** `POST /api/talks/<id>/token` gives the host `publish` with `sources: ['microphone']` and `message: true`; a listener `publish: false`, `subscribe: true` and `message: true`; a speaker the same as the host. All have `maxResolution: 'audio'`, billed at the audio rate. The role goes in the metadata, so the page splits the stage from the audience by it.
3. **Raise hand.** A listener sends `up` or `down` on the topic `hand` to the host only. The host's list keeps the latest hand of each listener from their current connection (`from.sid`): someone who comes back from the stage starts with the hand down.
4. **Invite to stage.** The host's button calls the Server Action `invite`, which checks the host's cookie, lifts any server mute on the listener's microphone, and sends the server message `{ "type": "invite", "invite": "<signed>" }` on the topic `stage` to that listener only (`rooms.sendMessage` with `to`). The invitation is a MAC of the room, the listener's identity and an expiry two minutes ahead. **Join the stage** gives `RoomProvider` a new `key`: the page leaves and joins again with a token for which the invitation was checked, then publishes the microphone. An invitation copied to someone else gives them a listener token.
5. **Back to the audience.** The Server Action `toAudience` mutes the speaker's microphone from the server and sends `{ "type": "audience" }`. The page joins again as a listener. A mute from the server holds for that identity and the microphone until the room closes, even if they join again, so a modified page cannot keep talking; only the server lifts it, which the next invitation does.
6. **Mute, remove, ban.** `mute` calls `participants.mute(room, identity, { muted, sources: ['microphone'] })`; the speaker's page shows `mutedByServer` and disables its own Unmute. `remove` calls `participants.remove`, with `{ ban: true }` for **Ban**: the listener cannot join again while their current tokens are valid.
7. **Live talks and the recap.** The home page is a Server Component that lists active rooms with `rooms.listAll`, keeps those named `talk-...`, and reads each one's participants. The recap reads the events of the last three days with `events.listAll`: `room.finished` gives the length and the peak number of people, and the host's `participant.joined` gives the topic.

## Before you go live

- **Your sign-in.** Replace the host passcode with your accounts, and the listener's name form with your sign-in if listeners should have accounts. Several hosts need their own identities: here every host is `host`.
- **The recap.** The events API keeps 30 days and lists every event of the project. For a lasting archive, or a busy project, store `room.started` and `room.finished` from [webhooks](https://purpleume.com/docs/webhooks/) in your database (verify the signature on the raw body and de-duplicate on the event id).
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. Listeners count. See [pricing](https://purpleume.com/pricing/).
- **Bans.** A ban lasts until the listener's current tokens expire (ten minutes here). To keep someone out for longer, record the ban and refuse the token in the token route.
- **Messages are not stored.** A message sent before a listener's messages are open is lost. That is why the host invites from a hand raised on the listener's current connection; if an invitation is not accepted, the host can send it again.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret or the passcode a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE (12 or more characters, see .env.example).` | Add a passcode of 12 or more characters in the same place |
| The talk page is a 404 | The link is incomplete, or it was made with another API key |
| `No live talks right now.` while a talk is on | The list needs the REST API: check that the secret is complete and that the key has not been revoked |
| The listener never sees the invitation | The hand was raised before the listener's messages were open, or the invitation expired after two minutes: invite again |
| `The host muted your microphone.` | Only the host can lift it |
| `the identity is banned from this room` | The host banned you from this talk; it lasts until your current token expires |
| `limit_exceeded` | The room is full for your plan. See Room size above |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of talk ids, invitations (one room, one listener, an expiry), the host's sign-in and new talks, the listener's name, the tokens of each role (grants, room, metadata, an invitation for someone else or another talk), the stage messages and raised hands, and, with a stand-in REST client, the live list, the recap and the host's actions. No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [REST API](https://purpleume.com/docs/api/), [webhooks](https://purpleume.com/docs/webhooks/).

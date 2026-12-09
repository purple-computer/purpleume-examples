# Community voice channels in Next.js

Always-open voice channels for a community site, like the voice rooms of a chat server. A sidebar lists the channels and who is in each one, even before you join. One click joins a channel with the microphone; clicking another leaves the first and joins the second. There are mute, deafen and push-to-talk buttons, a ring around whoever is talking, a channel where only moderators speak, a channel for moderators only, and mute, remove and ban buttons for moderators. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react). It needs no database.

**On the Pro plan, the free allowance and the beta credit cover about 1,330 hours of a five-person channel a month during the beta** (audio-only rooms), and the free allowance alone about 670 hours after it. Every member in a channel counts, listeners too. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=community-voice-channels&project-name=community-voice-channels&repository-name=community-voice-channels&env=PURPLEUME_API_SECRET,MODERATOR_PASSCODE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20moderators&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Fcommunity-voice-channels%23run-it)

The button copies this folder to your GitHub account and asks for two values. Who is in each channel comes from the REST API, so nothing is stored. [`render.yaml`](render.yaml) deploys the same app to Render.

| File | What it does |
| --- | --- |
| [`lib/channels.ts`](lib/channels.ts) | The channels, their rooms (`voice-<id>`), and which roles may join and speak in each |
| [`lib/purpleume.ts`](lib/purpleume.ts), [`app/api/channels/[id]/token/route.ts`](app/api/channels/[id]/token/route.ts) | The token: audio only, the microphone as the only source, `publish` only where the member may speak |
| [`app/api/channels/route.ts`](app/api/channels/route.ts) | The sidebar: who is in each channel, from `participants.list` of each room |
| [`app/api/channels/[id]/moderate/route.ts`](app/api/channels/[id]/moderate/route.ts) | Moderators only: mute and unmute a member's microphone, remove, ban |
| [`app/community.tsx`](app/community.tsx) | Client Component: the sidebar, one `RoomProvider` keyed by the channel, mute, deafen, push-to-talk, the moderator buttons |
| [`app/speaking.ts`](app/speaking.ts), [`lib/levels.ts`](lib/levels.ts) | The speaking ring: a Web Audio analyser on each microphone, a level and a short hold |
| [`lib/session.ts`](lib/session.ts), [`app/api/session/route.ts`](app/api/session/route.ts) | A stand-in sign-in: a name makes a member, the moderator passcode a moderator |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create `.env.local`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/community-voice-channels
   npm install
   cp .env.example .env.local
   ```

3. In `.env.local`, put the secret as `PURPLEUME_API_SECRET` and choose a `MODERATOR_PASSCODE` of 12 or more characters.
4. `npm run dev` and open http://localhost:3000. Sign in with a name and the moderator passcode, and click **General**.
5. In a private window (or another browser), sign in with another name and no passcode. The sidebar already shows the moderator in General. Click **General**: you hear each other, and the avatar of whoever talks gets a green ring. Click **Stage** to listen only, or use the moderator's buttons on the other member.

Use headphones or mute the speakers when both windows are on one computer, or they will feed back.

## How it works

1. **Channels are rooms.** Each channel is a room with a fixed name, `voice-general` and so on. Nobody creates it: the first member who clicks the channel starts the room and it ends when the last one leaves, which is what an always-open channel needs.
2. **Who may join and speak.** The token route reads the member from the signed cookie and checks the channel's roles. Members cannot get a token for **Moderators only** (403), and in **Stage** they get `publish: false`: they hear the moderators and cannot send sound. The token has `maxResolution: 'audio'` (billed at the audio rate) and `sources: ['microphone']`, and carries the member's role in its metadata. The server picks the identity at sign-in; the browser sends neither the room nor the identity.
3. **The sidebar.** `GET /api/channels` lists the participants of each visible channel's room with `participants.list` (an empty channel has no room and answers `not_found`). The page asks every four seconds, so a member sees who is in Help without joining it.
4. **One channel at a time.** The page has one `RoomProvider` whose `key` is the current channel. Clicking another channel changes the key: the old room is left and the new one joined. Once connected, the page publishes the microphone with `useMicrophone().start()` when the token allows it.
5. **Mute, deafen, push-to-talk.** Mute is `setMuted`, which keeps the track published and is instant. Deafen sets `RoomAudio silent` and mutes the microphone. Push-to-talk mutes the microphone and unmutes it while Space is held (not while typing in a field).
6. **The speaking ring.** purpleUMe does not compute it: the page does. Every unmuted microphone track, yours too, goes into a Web Audio `AnalyserNode`; a few times a second the page reads the levels, and [`lib/levels.ts`](lib/levels.ts) marks everyone above a level, holding the ring for 0.4 seconds between words.
7. **Moderation.** A moderator's buttons call `POST /api/channels/<id>/moderate`, which checks the role and calls `participants.mute(room, identity, { muted, sources: ['microphone'] })`, `participants.remove(room, identity)` or the same with `{ ban: true }`. A mute from the server holds for that member's microphone until the room closes, even if they rejoin; only the server lifts it (the **Unmute** button). The member's page shows `mutedByServer` as a notice and disables its own Unmute. A removed member sees why, and a banned one cannot rejoin while their current tokens are valid.

## Before you go live

- **Your accounts.** Replace `lib/session.ts` with your sign-in and take the roles from your accounts. Keep the rule that the server decides the identity and the role.
- **Channels in your database.** Move the list in `lib/channels.ts` to your database, with the roles that may join and speak in each.
- **Presence at scale.** Polling `participants.list` for every channel every few seconds is fine for a handful of channels. With many channels or many members, keep presence in your database from `participant.joined` and `participant.left` [webhooks](https://purpleume.com/docs/webhooks/) and push it to the pages.
- **Room size.** The Free plan allows 10 participants per room and 100 at a time across the project, Pro 25 per room and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Bans.** A ban keeps the identity out of the room until its current tokens expire (ten minutes here). To keep someone out for longer, record the ban in your database and refuse the token in the token route.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret or the passcode a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set MODERATOR_PASSCODE (12 or more characters, see .env.example).` | Add a passcode of 12 or more characters in the same place |
| The sidebar stays empty | The channel list needs the REST API: check that the secret is complete and that the key has not been revoked |
| `this channel is for moderators` | Sign out and sign in again with the moderator passcode |
| `the identity is banned from this room` | A moderator banned you from this channel; it lasts until your current token expires |
| Mute is greyed out and a notice says a moderator muted you | Only a moderator can lift it |
| `device_permission_denied` | Allow the microphone for the site in the browser |
| `limit_exceeded` | The room is full for your plan. See Room size above |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the channel rules, the sign-in (the passcode, the identity the server picks, a changed cookie), the token (audio only, the microphone, `publish` by channel and role, no token without sign-in or for a channel of another role), the sidebar route with a stand-in REST client (an empty channel, muted members), the moderator route (members refused, the calls for mute, unmute, remove and ban) and the speaking levels. No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [REST API](https://purpleume.com/docs/api/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).

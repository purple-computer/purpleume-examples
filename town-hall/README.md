# Company town hall in Next.js

Leadership speaks on a stage of a few cameras and slides, and the rest of the company watches. Employees type questions that go to the people on stage only; a host picks one and puts it on everyone's screen. Roles live in the token: hosts can publish, employees get a viewer token that can send messages but nothing else, and the Next.js server decides which is which from the sign-in. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react). It needs no database.

**On the Pro plan, the free allowance and the beta credit cover about 135 hours of a ten-person town hall a month during the beta** (one speaker and nine watching, 720p, video not moderated), and the free allowance alone about 65 hours after it. Everyone watching counts as a participant. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=town-hall&project-name=town-hall&repository-name=town-hall&env=PURPLEUME_API_SECRET,HOST_PASSCODE,EMPLOYEE_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20two%20passcodes%20of%2012%20or%20more%20characters%3A%20one%20for%20the%20speakers%2C%20one%20for%20everyone%20else&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for three values: your API key secret and the two passcodes. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/api/token/route.ts`](app/api/token/route.ts) | `POST`: a host token (camera, microphone, screen, messages) or an employee token (`publish: false`, messages), from the role in the signed cookie |
| [`app/api/on-screen/route.ts`](app/api/on-screen/route.ts) | `POST`: a host puts a question on everyone's screen, or takes it down, with a message from the server |
| [`app/api/sign-in/route.ts`](app/api/sign-in/route.ts) | The role's passcode and a name; the server makes the identity (`host-...` or `e-...`) and keeps it in a signed cookie |
| [`app/hall.tsx`](app/hall.tsx) | Client Component: the stage, the slides, the question on screen, the hosts' controls and inbox, the employees' question box |
| [`lib/town-hall.ts`](lib/town-hall.ts) | The room, identities, telling a host from an identity, cleaning a question |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/town-hall
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose two passcodes of 12 or more characters for `HOST_PASSCODE` and `EMPLOYEE_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, choose **Speak on stage**, type a name and the host passcode, and press **Go on stage**.
5. In a private window (or another browser), choose **Watch and ask questions** with the employee passcode and press **Watch the town hall**. Type a question and press **Ask**. It appears in the host's list; press **Put on screen** there, and the question shows on both pages. Press **Share slides** to share a window.

Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `town-hall/render.yaml`. Render asks for the three values, builds the app and checks `GET /healthz`.

## How it works

1. **Roles from the sign-in.** `POST /api/sign-in` checks the passcode of the role and makes the identity: `host-<uuid>` for speakers, `e-<uuid>` for employees. It keeps the role, the identity and the name in a signed, HTTP-only cookie.
2. **Roles in the token.** `POST /api/token` mints for the room `town-hall`. A host gets `sources: ['camera', 'microphone', 'screen']` and `message: true`. An employee gets `publish: false` and `message: true`: they receive the stage and can send questions, and purpleUMe refuses anything they try to publish.
3. **The stage.** `useParticipants()` filtered to identities that start with `host-`, and the first screen track from `useTracks({ sources: ['screen'] })` large above them. Since identities come from the server, nobody can make themselves look like a host. `RoomAudio` plays the speakers; if the browser blocks autoplay, a **Click to play the sound** button calls `resume()`.
4. **Questions go to the hosts only.** The question box sends with `useMessages('question').send(text, { to: hostIdentities })`. Other employees do not receive it. The hosts' inbox lists the questions that came from non-host identities, with the asker's name from the participant.
5. **The question on screen comes from the server.** **Put on screen** posts to `/api/on-screen`, which checks that the caller is a host and sends the question to the whole room with `rooms.sendMessage(room, { topic: 'on-screen', payload })`. A message sent by the server arrives without `from`; the pages show only such messages on this topic, so an employee who sends their own `on-screen` message changes nothing.
6. **Leaving.** **Leave** disconnects. When the last person leaves, the room ends.

## Before you go live

- **Your sign-in.** Replace the two passcodes with your company's identity provider, and keep a list of speakers per event. Keep the rule that the server makes the identity: the `host-` prefix is what the pages trust.
- **Questions are not stored.** A host who joins later does not see the questions sent before, and the question on screen is not shown to people who join after it was put up. Store questions in your database (and add votes there) if the event needs them.
- **One room.** Every sign-in joins the same room. For several events, give each one its own room name and pass it from the server.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100, and every viewer counts. For a larger company, run several rooms with the same speakers, or offer [WHEP](https://purpleume.com/docs/whep/) playback to people who only watch. See [pricing](https://purpleume.com/pricing/).
- **Recordings.** purpleUMe does not record. If you record the town hall, do it with your own participant program, such as [`go-recorder`](../go-recorder/), and tell people.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret or the passcodes a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Add both passcodes, 12 or more characters each, in the same place |
| **Ask** stays disabled | Nobody is on stage yet: questions go to the hosts, so a host has to be in the room |
| `the town hall has not started` | Nobody is in the room yet. Go on stage first |
| `not_connected: Another connection joined with the same identity` | The same sign-in joined from another tab or window. Each window needs its own sign-in |
| `The town hall is full` | The room is full for your plan. See Room size above |
| `device_permission_denied` | Allow the camera and microphone (and screen sharing) for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the sign-in (each role with its own passcode only), of the token route (the grants of hosts and employees, no token without a valid cookie), of the on-screen route with a stand-in for the REST client (hosts only, the message it sends, `not_found` when nobody is in the room) and of cleaning a question. No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).

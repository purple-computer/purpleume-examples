# Online exam proctoring in React

A Vite + React exam with a proctor. Candidates turn on their camera and microphone and share their entire screen before the questions open; their token lets them send those three and receive nothing, so they never see each other. The proctor watches a grid of candidates, opens one to see camera and screen side by side, sends a warning that only that candidate sees, and removes a candidate from the exam room. The server decides who is a proctor, checks with the REST API that a candidate's three tracks are really in the room before it hands out the questions, and refuses a removed candidate a new token.

**On the Pro plan, the free allowance and the beta credit cover about 138 hours of exams a month during the beta** (a proctor and nine candidates, 720p, video not moderated), and the free allowance alone about 69 hours after it. Every candidate and the proctor are participants and count toward the room size. If your project moderates video by default, moderation is billed on top, and each candidate's camera and screen are two videos. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=online-proctoring&project-name=online-proctoring&repository-name=online-proctoring&env=PURPLEUME_API_SECRET,PROCTOR_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20proctor%20passcode%20of%2012%20or%20more%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the proctors' passcode. On Vercel, Vite builds the page and the files in `api/` run as functions.

| File | What it does |
| --- | --- |
| [`api/token.js`](api/token.js) | `POST /api/token`: a candidate token (send camera, microphone and screen, receive nothing) or, with the passcode, a proctor token (receive everything, send messages) |
| [`api/start.js`](api/start.js) | `POST /api/start`: lists the room's participants and gives out the questions only when the candidate's camera, microphone and screen are published and not muted |
| [`api/remove.js`](api/remove.js) | `POST /api/remove`: checks the proctor's seat, ends the attempt and removes the candidate with `ban` |
| [`api/_lib.js`](api/_lib.js), [`api/_rest.js`](api/_rest.js) | Seats, the passcode check, the request limit, the ended attempts, and the REST client |
| [`src/Candidate.tsx`](src/Candidate.tsx) | The check before the exam, the screen picker and its surface check, the questions, the warning banner |
| [`src/Proctor.tsx`](src/Proctor.tsx) | The grid, the detail view, the warning, Remove and the event log |
| [`src/exam.ts`](src/exam.ts) | What is missing for each candidate, the surface check, and the warning messages |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later, a purpleUMe account, and a desktop browser: screen sharing is not available in mobile browsers.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/online-proctoring
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `PROCTOR_PASSCODE` of 12 or more characters, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows. In the first, enter an exam name and the proctor passcode. In the second, enter the same exam name without a passcode, click **Share entire screen** and pick the entire screen, then **Start the exam**. The proctor sees the candidate's camera in the grid; **Open** shows camera and screen together. Send a warning, stop the share with the browser's **Stop sharing** button and watch the grid, then **Remove** the candidate.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the functions without Vite. The dev server's live reload uses port 4404 ([`vite.config.ts`](vite.config.ts)).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `online-proctoring/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `PROCTOR_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. The Blueprint runs one instance, because ended attempts are kept in memory.

## How it works

1. **Two kinds of token.** A candidate's grants are `{ publish: true, subscribe: false, sources: ['camera', 'microphone', 'screen'], message: false }`: they send three tracks, receive no media and send no messages, but still receive the proctor's warnings. The proctor's are `{ publish: false, subscribe: true, sources: [], message: true }`.
2. **The whole screen, not a window.** The candidate's page calls `start()` of `useScreenShare()` from the click and reads `getSettings().displaySurface` of the track. A window (`window`) or a tab (`browser`) is stopped and the candidate is asked to pick again. Browsers that do not report the surface are let through; your exam rules decide what to do with them.
3. **The server checks before the questions.** The page keeps **Start the exam** disabled until camera, microphone and screen are on, but a page can be changed. `/api/start` lists the room's participants with `participants.listAll` and answers `409` with what is missing unless all three are published and not muted. Right after a track is published, the list may not show it yet, so the page tries up to four times, a second apart.
4. **The grid and the detail.** The proctor builds tiles from `useParticipants()`. Each tile says what is missing (camera off, microphone off, screen not shared) and turns red. With `adaptiveStream: true`, the small tiles are received at a low layer, and the opened candidate's camera and screen at full size.
5. **A log of what changed.** `trackUnpublished`, `trackMuted` and `participantLeft` (with its `reason`) write lines in the proctor's log, so a share that stopped for a minute is still visible later.
6. **Warnings to one identity.** `send(payload, { to: [identity] })` of `useMessages('warning')` reaches only that candidate. The candidate's page accepts a warning only from a `proctor-` identity, which only this server mints.
7. **Removal that holds.** `/api/remove` takes the proctor's identity from the seat, never from the page, marks the attempt as ended and calls `participants.remove(exam, identity, { ban: true })`. A ban lasts while the token in hand is valid; the token function also refuses a new token to a seat whose attempt has ended, so the candidate cannot reconnect. The candidate's page shows **The proctor ended your attempt.**
8. **A seat for reconnects.** The SDK calls `getToken` when a reconnect needs a fresh token. The seat is an HMAC of the identity with the exam, made by this server; the identity starts with `candidate-` or `proctor-`, so a candidate's seat never comes back as a proctor.

## Before you go live

- **Your sign-in.** Anyone who opens the page is a candidate here, and the passcode stands in for staff sign-in. Check that the signed-in user is booked for this sitting, use the attempt id as the identity, and give proctor tokens only to the proctor assigned to the room.
- **The attempt record.** The start, the removal and its reason are log lines, and the ended attempts are kept in memory per instance. Write them on the attempt in your database, and have the token function read them from there.
- **Room size.** The proctor and the candidates share one room: Free rooms hold 10 participants, Pro 25 and Business 100. Split a large exam into one room per proctor.
- **What counts as cheating.** The flags show what is missing; what to do about it, and whether to keep any footage, belongs to your exam rules.
- **Screen share audio is not sent.** The microphone covers the room.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **Where people join from.** Rooms run in Fremont, California. If many candidates are far from there, measure with `listRegions` and `measureRtt` of `@purpleume/rtc`.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `wrong proctor passcode` | Check `PROCTOR_PASSCODE`; it needs 12 or more characters, or nobody is a proctor |
| `unauthorized` | Check that the secret is complete and not revoked |
| **You shared a window** or **a browser tab** | Pick the entire screen in the browser's picker |
| `not shared yet: ...` after **Start the exam** | One of the three tracks is off or muted; turn it on and try again |
| The warning is not sent (`not_connected`) | The message connection opens just after joining; send it again |
| `limit_exceeded` | The room is full for your plan (Free 10, Pro 25, Business 100) |
| `device_permission_denied` | Allow the camera, the microphone and screen recording for the browser (on macOS, in System Settings) |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (the candidate's and the proctor's grants, the passcode, seats that keep their exam and their role, an ended attempt, the request limit, a missing secret), `/api/start` and `/api/remove` against a stubbed REST client (missing and muted tracks, a closed room, a proctor's seat where a candidate's belongs and the other way round, a target that is not a candidate, the reason, a candidate who already left) and the exam helpers (the surface check, the flags, the warnings and who may send them). No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [moderation of participants](https://purpleume.com/docs/api/), [simulcast](https://purpleume.com/docs/simulcast/).

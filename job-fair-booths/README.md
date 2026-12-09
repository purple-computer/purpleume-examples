# Virtual job fair: company booths with a line and one-to-one talks, in Next.js

A career fair online. Candidates walk the hall, join the line at up to three company booths, and see their place in each. Every booth has several recruiters working at once: a recruiter presses **Call next**, and the first candidate in that booth's line who is not already talking at another booth is called into a one-to-one talk with a time limit set by the booth. During the talk the recruiter writes notes, which are kept with the talk and exported as CSV for the company. Lines and talks are the app's own state: a candidate gets a purpleUMe token only for a talk a recruiter started with them, and every talk has a room of its own. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of one-to-one talks a month during the beta** (720p, video not moderated), about 5,000 talks of eight minutes, and the free allowance alone about 345 hours after it. Standing in line costs nothing: candidates join a room only when called. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=job-fair-booths&project-name=job-fair-booths&repository-name=job-fair-booths&env=PURPLEUME_API_SECRET,RECRUITER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20recruiters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the lines and the talks, and asks for two values: your API key secret and the recruiters' passcode. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/api/talk/token/route.ts`](app/api/talk/token/route.ts) | `POST`: the candidate's token, only for a talk a recruiter started with them; 409 while they only stand in line |
| [`app/api/recruiter/next/route.ts`](app/api/recruiter/next/route.ts), [`lib/fair.ts`](lib/fair.ts) | **Call next**: the first candidate in the booth's line who is not talking elsewhere (the others keep their place), and a new talk with a room of its own |
| [`app/api/recruiter/token/route.ts`](app/api/recruiter/token/route.ts) | `POST`: the recruiter's token for their current talk |
| [`app/api/recruiter/end/route.ts`](app/api/recruiter/end/route.ts), [`lib/talks.ts`](lib/talks.ts) | Ending a talk (the record first, then `rooms.close`), and the booth's time limit |
| [`app/api/recruiter/notes/route.ts`](app/api/recruiter/notes/route.ts), [`app/api/recruiter/export/route.ts`](app/api/recruiter/export/route.ts) | The recruiter's notes on a talk, and the booth's talks as CSV |
| [`app/api/hall/route.ts`](app/api/hall/route.ts), [`app/api/lines/route.ts`](app/api/lines/route.ts), [`app/api/candidate/route.ts`](app/api/candidate/route.ts) | The booths with their lines, joining and leaving a line (three at most), the candidate's sign-in |
| [`app/api/webhooks/purpleume/route.ts`](app/api/webhooks/purpleume/route.ts), [`lib/webhook.ts`](lib/webhook.ts) | `participant.left`: the talk ends when the candidate leaves, even if a page was closed |
| [`app/page.tsx`](app/page.tsx) | Client Component: the candidate's hall, the places in line and the talk |
| [`app/recruiter/page.tsx`](app/recruiter/page.tsx) | Client Component: the recruiter's console with the line, **Call next**, the talk, the notes and the talks so far |
| [`app/call.tsx`](app/call.tsx) | The one-to-one talk with the time left |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/job-fair-booths
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `RECRUITER_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/recruiter, type a name, choose **Lumen Health Data** and sign in with the passcode.
5. In two private windows (or other browsers), open http://localhost:3000, enter a name and a field of study, and press **Join the line** at Lumen Health Data (and at other booths if you like).
6. On the console press **Call next**. The first candidate's page says the recruiter is ready; press **Join the talk** there. Write a note, press **End talk**, then **Call next** again for the second candidate.

Use headphones or mute the speakers, or the windows will feed back. On your computer the lines and talks are kept in memory, so they are gone when the server restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `job-fair-booths/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`. With one instance the state can stay in memory, but it is lost on every deploy: set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to keep it.

## How it works

1. **Lines.** Each booth has a line of candidate ids. `POST /api/lines` adds the candidate to a line and refuses a fourth one. The hall page asks `GET /api/hall` every three seconds for the lengths and the candidate's places.
2. **Call next.** `POST /api/recruiter/next` takes a lock, skips the candidates who are in a talk at another booth (they keep their place) and takes the first one left out of this booth's line. The talk gets the booth's time limit and a room of its own, `talk-<uuid>`, so one conversation never runs into the next and each webhook names exactly one talk.
3. **The line is a check.** `POST /api/talk/token` answers 409 until a recruiter has started a talk with the candidate; then it mints a token for that talk's room only, with `camera` and `microphone` and messages turned off. The recruiter's console joins the same room with its own token.
4. **You are next.** The candidate's next poll shows the company and the recruiter, with a short sound. **Join the talk** mounts `RoomProvider`, whose `getToken` asks the token route; the page shows the time left.
5. **The time limit.** Every request of the hall and the console first ends the talks that ran over the booth's limit, and closes their rooms with `rooms.close`: both pages are disconnected with `room_closed`. The pages poll every three seconds, so a talk ends within seconds of its limit while either page is open. On a long-running server, a timer can do the same.
6. **Ending and leaving.** **End talk** ends the record first, so the candidate gets no new token, then closes the room. If the candidate closes the page, the console shows that they left (`participantLeft`); with the webhook set up, the server ends the talk by itself.
7. **Notes.** The console saves the notes with the talk when the field loses focus or on **Save notes**. **Download the talks with notes** gives the booth's finished talks as CSV for the company.

## Webhooks

The webhook is optional. Without it, the recruiter presses **End talk** after the candidate left.

1. Deploy the app, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `participant.left`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The route checks the signature on the raw body (`request.text()`), ignores repeated deliveries by their event id, and ends the talk whose candidate left.

## Before you go live

- **Your sign-in.** Replace the candidate form with the university's sign-in, and the shared recruiter passcode with an account per recruiter tied to their company. Keep the rule that the server makes the ids and the rooms.
- **Your booths.** The booths are a list in [`lib/fair.ts`](lib/fair.ts). Keep them, their roles and their time limits in your database, and add CVs to the candidate's record (room messages are for live events, not files).
- **Notes are personal data.** Decide who at each company may read the notes and how long you keep them, and tell candidates.
- **Moderation.** If your project moderates camera video, flagged video is blurred or blocked as your settings say. The recruiter can end any talk from the console.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret or the passcode a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set RECRUITER_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Add an Upstash Redis database` | On Vercel the state needs Redis: add Upstash under Storage in the project, and deploy again |
| `you can stand in 3 lines at a time` | Leave a line before joining another one |
| `nobody in line can talk now` | The line is empty, or everyone in it is talking at another booth; try again in a minute |
| `no recruiter has called you yet` | The candidate is still in line; a recruiter has to press **Call next** |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the routes with a stand-in for the REST client (no token in line, the talk's room and grants for both sides, a candidate talking elsewhere skipped and kept in line, three lines at most, ending a talk and the time limit closing the room, `not_found`, notes saved by the talk's recruiter only and the CSV, recruiter-only routes, a forged cookie) and of the webhook (the candidate leaving ends the talk once, a wrong signature is refused). No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [webhooks](https://purpleume.com/docs/webhooks/), [concepts](https://purpleume.com/docs/concepts/).

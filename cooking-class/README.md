# Two-camera online cooking class, in Next.js

A cooking instructor teaches a class where the pan matters as much as the face. The instructor joins from a laptop that sends the face and the voice, and opens a QR code on a second device (a tablet, a phone or another computer) over the counter: that device joins the same room as a second participant that sends its camera only. Students watch the counter view large and the face small, swap them with one click, raise a hand or type a question, and see the recipe step the instructor is on. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react). It needs no database.

**On the Pro plan, the free allowance and the beta credit cover about 140 hours of classes a month during the beta** (the laptop, the counter device and eight students, 720p, video not moderated), and the free allowance alone about 70 hours after it. Every student and the counter device count as participants. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=cooking-class&project-name=cooking-class&repository-name=cooking-class&env=PURPLEUME_API_SECRET,INSTRUCTOR_PASSCODE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20instructor&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Fcooking-class%23run-it)

The button copies this folder to your GitHub account and asks for two values. Nothing is stored: classes, the students' link, the counter device's code and the students' cookies are signed with keys derived from your API key secret. [`render.yaml`](render.yaml) deploys the same app to Render.

| File | What it does |
| --- | --- |
| [`lib/purpleume.ts`](lib/purpleume.ts), [`app/api/classes/[id]/token/route.ts`](app/api/classes/[id]/token/route.ts) | The three kinds of token: the instructor by the session cookie, the counter device with its code (camera only, receives nothing), a student by the cookie made when they entered their name (watch only, with messages) |
| [`app/class/[id]/instructor.tsx`](app/class/[id]/instructor.tsx) | The instructor's console: face camera and microphone, the QR code for the counter device, the recipe steps, raised hands and questions |
| [`app/class/[id]/counter/counter-camera.tsx`](app/class/[id]/counter/counter-camera.tsx) | The counter device's page: joins as `instructor-counter` and sends the back camera |
| [`app/class/[id]/student.tsx`](app/class/[id]/student.tsx), [`app/class/[id]/tile.tsx`](app/class/[id]/tile.tsx) | The student's page: the name form, the two views with a swap, the simulcast layer of each view, raise hand, questions, the current step |
| [`lib/kitchen.ts`](lib/kitchen.ts) | The identities, the message topics, the recipe and step messages, raised hands, who is shown large, and sending again while messages are still opening |
| [`app/api/classes/route.ts`](app/api/classes/route.ts), [`app/api/classes/[id]/counter/route.ts`](app/api/classes/[id]/counter/route.ts), [`app/api/classes/[id]/join/route.ts`](app/api/classes/[id]/join/route.ts), [`lib/classes.ts`](lib/classes.ts) | Opening a class and the students' link; the counter device's link; a student's name and identity |
| [`lib/session.ts`](lib/session.ts) | A stand-in sign-in for the instructor (passcode, signed cookie) and the students' signed cookie |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create `.env.local`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/cooking-class
   npm install
   cp .env.example .env.local
   ```

3. In `.env.local`, put the secret as `PURPLEUME_API_SECRET` and choose an `INSTRUCTOR_PASSCODE` of 12 or more characters.
4. `npm run dev`, open http://localhost:3000, sign in with the passcode and click **Open a class**, then **Go to the class** and **Start the class**.
5. Click **Show the code** and open the link under the QR code in another browser window: that window is the counter device. Click **Start the counter camera**.
6. Open the students' link in a private window, enter a name and join. You see the counter view large and the instructor small. Raise a hand, send a question, and press **Send the first step** on the instructor's console.

A phone or tablet can open the counter page only over HTTPS: deploy the app, or start a tunnel such as `cloudflared tunnel --url http://localhost:3000` and open the instructor's page through it before you show the code. Use headphones or mute the speakers when the windows are on one computer, or they will feed back.

## How it works

1. **Three tokens for one room.** The room is `class-<id>`. The token route checks who asks: the instructor's signed cookie gives `instructor`; the code after `#c=` in the counter link gives `instructor-counter`; a student's signed cookie gives the identity the server picked for them (`student-<random>`) and the name they typed. The students' key and the counter code are HMACs of the class id and an end time, so they stop working after four and three hours. Being after `#`, they never reach the server with the page request or its logs.
2. **Grants written out.** The instructor may send camera and microphone and send messages. The counter device may send its camera only and receives nothing (`subscribe: false`), so it adds no second microphone and no echo, and saves its battery. Students have `publish: false` and `message: true`: they watch, and their hands and questions are messages.
3. **Two views, two layers.** Cameras are sent with simulcast. The student's page finds each device by its identity, shows the counter view large and the face small, and calls `setQuality('high')` on the large one and `setQuality('low')` on the small one, so two video tracks fit a home connection. **Swap counter and face** turns it round, and the qualities follow.
4. **Hands and questions.** Students send `up` or `down` on the topic `hand` and their questions on `question`, each `to: ['instructor']`, so other students do not see them. The console keeps the latest hand of each student who is still in the room. The sender's identity comes from the server (`from.identity`), not from the message.
5. **Recipe steps.** The instructor types one step per line and moves through them; each step goes to everyone on the topic `step`. Messages are not stored, so a student who comes in late sends a `sync` message once their messages are open and the console answers with the current step to that student only. Students accept steps only from the identity `instructor`.
6. **The first message.** Right after joining, a send can be refused with `not_connected` while the message channel opens. `sendWithRetry` in [`lib/kitchen.ts`](lib/kitchen.ts) tries again for a few seconds.

## Before you go live

- **Your sign-in and schedule.** Replace `lib/session.ts` with your sign-in, take the class id from your schedule and the end time of the links from the class's slot (`lib/classes.ts`). If only booked students may join, check the booking in the join route instead of the link key.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. The laptop and the counter device count, so a Free project fits eight students. See [pricing](https://purpleume.com/pricing/).
- **Detail.** The tokens ask for 720p, the most the Free plan allows. On a Business project you may raise `maxResolution` to `1080p` in `lib/purpleume.ts` for close-ups of knife work.
- **The counter device.** On iPhone and iPad, open the counter page in Safari and keep it in front: the browser stops the camera when the page goes to the background. The page asks the browser to keep the screen on where it allows it.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret or the passcode a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set INSTRUCTOR_PASSCODE (12 or more characters, see .env.example).` | Add a passcode of 12 or more characters in the same place |
| `open the class link exactly as you were sent it` | The part after `#k=` is missing or changed, or the link is older than four hours |
| `scan the code on the instructor's screen again` | The counter link is older than three hours or was cut; show a new code |
| The counter device shows no camera | Open the page over HTTPS, allow the camera, or pick the camera in the list |
| Students see only the instructor | The counter device has not started, or it left; the face is shown large until it comes back |
| `limit_exceeded` | The room is full for your plan. See Room size above |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the routes (the passcode, opening a class, the students' key and name, the counter code and its expiry, each role's identity, grants and room, the same identity on a reconnect, and no token without the right proof) and of [`lib/kitchen.ts`](lib/kitchen.ts) (recipe steps, questions, raised hands, who is shown large, and sending again after `not_connected`). No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [simulcast](https://purpleume.com/docs/simulcast/), [server SDKs](https://purpleume.com/docs/server-sdks/).

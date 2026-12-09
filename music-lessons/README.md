# Online music lessons with a hands camera, in Next.js

A teacher and a student meet for a lesson where the sound of the instrument matters more than the face. The page captures the microphone in **Music mode**, with the browser's echo cancellation, noise suppression and automatic volume turned off, so held notes and quiet passages come through. The teacher puts a phone on a stand above the keys or strings and scans a QR code: the phone joins the same room as a second participant that sends its camera only, and the student sees the hands large and the face small.

**On the Pro plan, the free allowance and the beta credit cover about 460 hours of lessons a month during the beta** (teacher, student and phone, 720p, video not moderated), and the free allowance alone about 230 hours after it. The phone is a participant, and its minutes count like anyone's. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=music-lessons&project-name=music-lessons&repository-name=music-lessons&env=PURPLEUME_API_SECRET,TEACHER_PASSCODE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20teacher&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Fmusic-lessons%23run-it)

The button copies this folder to your GitHub account and asks for two values. Nothing is stored: lessons, the student's link and the phone's code are signed with your API key secret. [`render.yaml`](render.yaml) deploys the same app to Render.

| File | What it does |
| --- | --- |
| [`app/api/lessons/[id]/token/route.ts`](app/api/lessons/[id]/token/route.ts), [`lib/purpleume.ts`](lib/purpleume.ts) | The token: the teacher by the session cookie, the student with the key of their link, the phone with its code; camera only for the phone |
| [`app/lesson/[id]/lesson-room.tsx`](app/lesson/[id]/lesson-room.tsx) | The lesson page: sound setup with Music mode, the connection check, the QR code for the phone, the layout, the stats line |
| [`app/lesson/[id]/hands/hands-camera.tsx`](app/lesson/[id]/hands/hands-camera.tsx) | The phone's page: joins as `teacher-hands` and sends the back camera |
| [`lib/music.ts`](lib/music.ts) | The microphone options of Music mode, the round-trip advice, the stats line, and who is shown large |
| [`app/api/lessons/route.ts`](app/api/lessons/route.ts), [`app/api/lessons/[id]/phone/route.ts`](app/api/lessons/[id]/phone/route.ts), [`lib/lessons.ts`](lib/lessons.ts) | Opening a lesson and the student's link; the phone's link, for two hours |
| [`lib/session.ts`](lib/session.ts) | A stand-in sign-in for the teacher (passcode, signed cookie) |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create `.env.local`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/music-lessons
   npm install
   cp .env.example .env.local
   ```

3. In `.env.local`, put the secret as `PURPLEUME_API_SECRET` and choose a `TEACHER_PASSCODE` of 12 or more characters.
4. `npm run dev`, open http://localhost:3000, sign in with the passcode and click **Open a lesson**. Open the student's link in a private window and join from both. Wear headphones before you tick **Music mode**.
5. For the hands camera, click **Show the code** on the teacher's page. A phone can open the page only over HTTPS: deploy the app, or start a tunnel such as `cloudflared tunnel --url http://localhost:3000` and open the teacher's page through it before you show the code.

## How it works

1. **Three tokens for one room.** The room is `lesson-<id>`. The token route checks who asks: the teacher's signed cookie gives `teacher`, the key after `#k=` in the student's link gives `student`, and the code after `#c=` in the phone's link gives `teacher-hands`. The key and the code are HMACs of the lesson id and an end time, so they stop working after three and two hours. Being after `#`, they never reach the server with the page request or its logs.
2. **Grants written out.** Teacher and student may send camera and microphone. The phone may send its camera only and receives nothing (`subscribe: false`), so it adds no second microphone and no echo, and saves its battery. Nobody gets messages.
3. **Music mode.** The choice is kept in `localStorage`, and the switch stays disabled until **I am wearing headphones** is ticked: without echo cancellation the speakers come back through the microphone. The page publishes with `useMicrophone().start({ deviceId, echoCancellation: false, noiseSuppression: false, autoGainControl: false })`. Calling `start` with options again replaces the capture on the same published track, so changing the mode or the microphone during the lesson takes effect at once. The page shows what the browser applied (`getSettings()` of the track), since a browser or a Bluetooth headset may keep a setting on.
4. **Microphones plugged in during the lesson.** The list follows `devicechange`, and the room's `devicesChanged` event; when the chosen microphone is gone the page falls back to the default one.
5. **The connection check.** Before joining, the page calls `listRegions()` and `measureRtt()` from `@purpleume/rtc/rtt` (no token, not billed) and measures two round trips: to the nearest connection point, which is the student's own line, and to the region where the room lives, which the other person's sound passes through. The advice goes by the second. During the lesson `useRoomStats` shows the round trip, packet loss and bitrates every two seconds, so the teacher can tell a network problem from an instrument problem.
6. **The layout.** The student's page finds the phone by its identity and shows it large with the teacher's face small; **Swap hands and face** turns it round. The teacher sees the student large.

## Lessons over a call

Two people cannot play in time with each other over a call: the delay between them is too long for an ensemble. Build the lesson around taking turns: the teacher plays, the student listens, then plays back. Video and audio go through Fremont, California; measure the round trip from your students before promising a level of responsiveness.

On iPhone, open the phone's page in Safari and keep it in front: the browser stops the camera when the page goes to the background. The page asks the browser to keep the screen on where it allows it.

## Make it yours

- Take the lesson id from your bookings and the end time of the links from the booked slot (`lib/lessons.ts`), and replace `lib/session.ts` with your sign-in.
- The free test project is limited to 720p; raise `maxResolution` in `lib/purpleume.ts` on a paid plan if the hands camera needs more detail for sheet music or fingering.

## Check it

```sh
npm test
npm run typecheck
npm run build
```

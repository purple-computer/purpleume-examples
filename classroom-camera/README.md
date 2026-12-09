# Stream a fixed classroom camera to remote students

A camera on the classroom wall and a microphone on the ceiling, so that students at home can follow the lesson. A small PC in the classroom runs FFmpeg, which captures both, encodes H.264 Constrained Baseline and Opus, and publishes them into the class room over [WHIP](https://purpleume.com/docs/whip/). Remote students join from a page, watch the classroom, and raise a hand with a message; the teacher calls on one of them from a panel on the desk laptop, and only then does that student's microphone go live. The teacher can also share slides and mute a student from the server.

**On the Pro plan, the free allowance and the beta credit cover about 138 hours of lessons a month during the beta** (the classroom camera, the teacher's laptop and 8 students: 10 participants, 720p, video not moderated), and the free allowance alone about 69 hours after it. If your project moderates video by default, the classroom camera and the slides are moderated and billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`camera.mjs`](camera.mjs) | Runs on the classroom PC: gets the camera's token from the class server, starts FFmpeg with the capture devices and the WHIP output, and starts it again with a fresh token when it stops |
| [`app.mjs`](app.mjs) | The class server's routes: the camera token behind `CAMERA_KEY`, student tokens behind `STUDENT_PASSCODE`, the teacher's token, the server mute and the end of the lesson behind `TEACHER_PASSCODE` |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the class server |
| [`public/student.html`](public/student.html) | The student page (`/`): the classroom large, the slides beside it, **Raise hand**, and the microphone once the teacher calls on them |
| [`public/teacher.html`](public/teacher.html) | The teacher panel (`/teacher`): what students see, the raised hands with **Call on**, **End turn**, **Mute** and **Unmute**, **Share slides** and **End the lesson** |
| [`test/classroom.test.mjs`](test/classroom.test.mjs) | Tests of the tokens and their grants, the passcodes, the mute and close calls, FFmpeg's arguments and the restart, with the REST API and FFmpeg replaced |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The class server's container and the Railway and Render settings. FFmpeg is not in it: it runs in the classroom |

## Run it

You need Node.js 20.6 or later and a purpleUMe account. On the classroom PC you also need FFmpeg 8.1 or later built with the `whip` muxer: check with `ffmpeg -hide_banner -muxers | grep whip`. Many distribution packages leave the muxer out, because it needs FFmpeg built with OpenSSL (`--enable-openssl`). Do not use 8.0.x: it makes DTLS certificates that the media servers refuse about half the time.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/classroom-camera
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, and a `CAMERA_KEY`, a `TEACHER_PASSCODE` and a `STUDENT_PASSCODE` of 12 characters or more each. Start the class server:

   ```sh
   npm run dev
   ```

4. In a second terminal, start the classroom side. With `CAPTURE=test` (the default in `.env.example`) FFmpeg sends a test picture and a tone, so you can try everything on one computer:

   ```sh
   npm run camera
   ```

5. Open http://localhost:3000, type a name and the student passcode, and click **Join**: the test picture appears after a few seconds. In another window open http://localhost:3000/teacher and type the teacher passcode. Click **Raise hand** on the student page, then **Call on** in the panel: the student's microphone goes live and the panel plays it.

### On the classroom PC

Copy `camera.mjs` and `package.json` to the classroom PC (it needs no packages), and set `SERVER_URL` to your class server, `CAMERA_KEY`, and `CAPTURE`:

| `CAPTURE` | Devices | `VIDEO_DEVICE` / `AUDIO_DEVICE` |
| --- | --- | --- |
| `linux` | V4L2 camera and ALSA microphone | `/dev/video0` and `default` unless set; `v4l2-ctl --list-devices` and `arecord -L` list them |
| `windows` | DirectShow | the names from `ffmpeg -list_devices true -f dshow -i dummy` |
| `mac` | AVFoundation | the indexes from `ffmpeg -f avfoundation -list_devices true -i ""` |
| `test` | none: a test picture and a tone | |

Run it as a service that starts before the first lesson and stops after the last one, for example a systemd unit with `Restart=always` and a timer, or a Windows scheduled task. The camera then shows up in the room as `classroom-camera`, named after `CLASSROOM_NAME`.

### On Railway

Create a service from this repository with the root directory `classroom-camera`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `CAMERA_KEY`, `TEACHER_PASSCODE`, `STUDENT_PASSCODE`, `ROOM` and `TRUST_PROXY=1` in the service's variables, and give it a public domain. Use that domain as `SERVER_URL` on the classroom PC.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `classroom-camera/render.yaml`. Render asks for the secret, the camera key and the passcodes, builds the Dockerfile and checks `GET /healthz`.

## How it works

1. **The camera token.** The classroom PC posts to `/api/camera-token` with `Authorization: Bearer <CAMERA_KEY>`. The server mints `{ room, identity: 'classroom-camera', name: CLASSROOM_NAME, ttl: 3 hours, grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false } }` and answers it with the WHIP URL. The token is the stream key: it names the room and the identity. WHIP checks it only when a session starts, so `camera.mjs` asks for a new one before every start of FFmpeg.
2. **FFmpeg.** The capture input of the chosen `CAPTURE`, then the encoder settings of the WHIP docs: scaled to 720p at most, 30 fps, `libx264 -profile:v baseline -bf 0 -g 60` (a keyframe every 2 s, no B-frames), 1500 kbit/s constant, `libopus` at 48 kHz, and `-f whip -pkt_size 1200 -ts_buffer_size 1048576 -authorization <token> https://global.rtc.purpleume.com/whip`. The larger UDP send buffer keeps a keyframe from filling the default one, which stops FFmpeg with `UDP send blocked` a few seconds after it connects.
3. **Restarts.** FFmpeg connects to the first ICE candidate of the server's answer only. When that candidate is TCP, or IPv6 on a classroom network without it, the session does not come up (`Could not write header`) and `camera.mjs` tries again after a second. Any other stop (the camera unplugged, the network gone) waits 2 s, then longer each time up to 30 s. Ctrl+C or `SIGTERM` sends FFmpeg `SIGINT`, and FFmpeg ends its session with `DELETE`.
4. **Students.** `/api/student-token` checks `STUDENT_PASSCODE` and the name and mints `{ publish: true, subscribe: true, sources: ['microphone'], message: true }`: a student can never publish a camera or a screen. The answer also carries a "seat" (the identity with an HMAC), so that `getToken` gets the same identity when the SDK reconnects.
5. **Raise hand and call on.** The student page sends `room.sendMessage('{"raised":true}', { topic: 'hands', to: 'teacher' })`. The teacher panel lists the hands and, on **Call on**, sends `{"allowed":true}` on the `speak` topic to that student only. The student page accepts `speak` only from the identity `teacher`, which only the server can give out, and then calls `localParticipant.publishMicrophone()`; **End turn** makes it unpublish again. The first message right after joining can fail with `not_connected`; both pages send it again.
6. **Server mute.** **Mute** posts to `/api/mute`, which calls `participants.mute(room, identity, { muted: true, sources: ['microphone'] })`. It holds for that student and source until the room closes, even if they publish again or rejoin, and only the server lifts it: **Unmute** calls the same route with `muted: false`.
7. **Slides.** The teacher's token allows only `screen`: the laptop shares slides with `publishScreen({ contentHint: 'detail' })`, and the classroom microphone carries the teacher's voice. The panel does not play the classroom's own sound, which would come back out of the laptop as an echo.
8. **End of the lesson.** **End the lesson** calls `rooms.close`. Everyone is disconnected, the server mutes are cleared, and the next lesson starts in a fresh room. Stop the classroom side first; otherwise it starts a new session, which opens the room again.

## Before you go live

- **Your sign-in.** Replace the passcodes with your school's sign-in: check that the student is enrolled in this lesson before minting their token, and that the teacher teaches it. Pick the room from your timetable instead of `ROOM`, one room per lesson or per classroom and day.
- **The camera key.** `CAMERA_KEY` lets the classroom PC publish into the room. Give each classroom its own key and room, and keep the key out of the image of shared machines.
- **Room size.** The classroom camera and the teacher's laptop are participants too. A Free room holds 10 participants, a Pro room 25, a Business room 100.
- **Sound.** A boundary microphone near the front picks up the teacher better than a camera microphone. Play remote students through a speaker the room microphone hears as little as possible, or the class hears them twice.
- **Network.** FFmpeg's whip muxer uses the first candidate of the server's answer and does not use TURN. The classroom network must allow outbound UDP. A few `WHIP session did not come up, trying again` lines are expected; a stream that never comes up points to the network.
- **Consent.** Tell students and their parents that the classroom is streamed, and follow your school's rules for recording and showing minors.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET, CAMERA_KEY, ...` | Put them in `.env` (or the service's variables), each passcode and key 12 characters or more, and restart |
| `camera token: HTTP 401` in `camera.mjs` | `CAMERA_KEY` on the classroom PC differs from the server's |
| `Unknown format 'whip'` or `Requested output format 'whip' is not a suitable output format` | This FFmpeg has no whip muxer. Use FFmpeg 8.1 or later built with `--enable-openssl`, and set `FFMPEG_PATH` to it |
| `ssl/tls alert bad certificate` | FFmpeg 8.0.x: its DTLS certificate is refused about half the time. Use 8.1 or later |
| `UDP send blocked, please increase the buffer via -ts_buffer_size` | Keep `-ts_buffer_size 1048576` in the arguments; on Linux, raise `net.core.wmem_max` if it still appears |
| `Could not write header` again and again | Every answer's first candidate was one FFmpeg cannot use. Check that the classroom PC can send UDP to the internet |
| `Cannot open video device` / `Could not find video device` | Check `VIDEO_DEVICE` with the commands in the table above, and that no other program (a video call) holds the camera |
| Students see the picture but hear nothing | The microphone device is wrong (`AUDIO_DEVICE`), or the browser blocked playback: click the page |
| **Call on** does nothing on the student page | The student's message channel was not open yet. Click **Call on** again |
| A student stays silent after **Unmute** | They unpublished in between: call on them again so the page publishes the microphone |

## Test

```sh
npm test
```

runs the tests with the REST API and FFmpeg replaced: the camera token's identity and grants and its key, the student and teacher tokens and passcodes, the seat, the mute and close calls, FFmpeg's capture inputs and encoder settings, and the restart after a WHIP session that did not come up. No request goes to purpleUMe and FFmpeg is not started.

More: [WHIP ingest](https://purpleume.com/docs/whip/), [messages](https://purpleume.com/docs/messages/), [web SDK](https://purpleume.com/docs/web-sdk/), [REST API](https://purpleume.com/docs/api/).

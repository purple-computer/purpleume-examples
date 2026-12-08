# Online class: one teacher, many students

A teacher starts a class and gives the students a code. Students join with their name and watch and hear the teacher, who can share their screen. Students raise a hand; the teacher lets one of them speak, and everyone sees and hears that student until the teacher stops them. There is a text chat, and purpleUMe checks every video and blurs or hides what it flags.

**Status:** This example has not yet been tested on Vercel and Upstash. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel と Upstash での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 52 hours of class a month during the beta** (a teacher and nine students, with the teacher's camera and screen moderated the whole time), and the free allowance alone about 26 hours after it. Every student on camera adds to the cost while they speak. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each moderated video: about 30 minutes or 5 hours of class with the teacher's camera and screen. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=online-class&project-name=online-class&repository-name=online-class&env=PURPLEUME_API_SECRET,TEACHER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%208%20or%20more%20characters%20that%20the%20teacher%20types%20to%20start%20a%20class&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the classes, and asks for two values: your API key secret and the teacher's passcode.

| File | What it does |
| --- | --- |
| [`app/teacher.tsx`](app/teacher.tsx) | Client Component: the teacher's camera, microphone and screen share, the list of students with Allow to speak, and the chat |
| [`app/student.tsx`](app/student.tsx) | Client Component: watching the class, raising a hand, joining again with a new token when the teacher allows or stops speaking |
| [`app/api/teacher/route.ts`](app/api/teacher/route.ts) | Checks the teacher's passcode and starts a class: the server makes the class code and the room name |
| [`app/api/join/route.ts`](app/api/join/route.ts) | A student joins with the code and a name; the server makes their identity |
| [`app/api/token/route.ts`](app/api/token/route.ts) | A connection token for the visitor's class, with the grants the server decides |
| [`app/api/speak/route.ts`](app/api/speak/route.ts) | The teacher allows a student to speak, or stops them |
| [`app/api/end/route.ts`](app/api/end/route.ts) | The teacher ends the class: everyone is disconnected |
| [`lib/memory-store.ts`](lib/memory-store.ts), [`lib/redis-store.ts`](lib/redis-store.ts) | Classes and sessions: in memory on your computer, in Redis when it is deployed |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/online-class
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of 8 or more characters for `TEACHER_PASSCODE`, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type the passcode under "Teach a class" and press Start a class. The page shows the class code and a link.
5. Open the link in a private window (or another browser), type a name and press Join. Open one more to have two students. Press Share screen in the teacher's window, raise a hand in a student's window, and press Allow to speak next to that student.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person.

On your computer the classes are kept in memory, so they are gone when the server restarts. Nothing else is needed.

## How it works

1. **The teacher.** The passcode is checked on the server and stands in for your sign-in. The server makes a class code, such as `K7MQ2D`, and a room name that nobody types. The teacher's token allows the camera, the microphone and the screen.
2. **Students.** A student sends only the code and a name. The server looks up the room, makes a random identity for the student, and keeps both in its store, behind a random cookie. The browser never picks a room or an identity, and the identity others see is not the cookie.
3. **Watching.** A student's token has `publish: false`: they receive the teacher's video and audio, and can send chat messages, but purpleUMe refuses anything they try to publish.
4. **Screen share.** `publishScreen()` publishes the screen as a second video track next to the camera. Students show it large, with the teacher's camera beside it. When the teacher stops sharing from the browser's own bar, the SDK unpublishes the track.
5. **Raising a hand.** The student's page sends a message with the topic `hand` to the teacher only.
6. **Allowing to speak.** A token's grants are fixed for the connection it opens; they cannot be changed while the student is connected. So when the teacher presses Allow to speak, the server records the decision and sends the student a message with the topic `speak` from the REST API. The student's page leaves and joins again with a new token from `/api/token`, which now allows the camera and the microphone, and publishes both. Everyone sees the new tiles appear. Messages from the server arrive without a sender, and the page acts only on those, so another student cannot fake one; and the decision is in the token, so a page that rejoins without it can still publish nothing.
7. **Stopping.** Stop speaking records the decision, mutes the student's camera and microphone for the room through the REST API (it takes effect at once, whatever the student's page does), and sends the same message, so the page joins again with a token that cannot publish. Until it has, the student's page shows the microphone as muted by the teacher: a mute set by the server can only be lifted by the server, and the SDK refuses to unmute it with `forbidden`.
8. **Moderation.** Every token turns moderation on. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
9. **Ending.** End class removes the class from the store first, so nobody gets a new token, then closes the room, which disconnects everyone.
10. **Limits.** Every endpoint counts requests per session and per IP address. Starting a class allows 10 tries in 10 minutes per IP address, so the passcode cannot be guessed by trying.

## Before you go live

This example shows the mechanics. Running classes is your responsibility:

- **Sign-in.** Replace the shared passcode with your own accounts for teachers, and, if your classes are not open to anyone with the code, for students too. Keep the rule that the server decides the room and the identity.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is blurred or hidden for what it shows. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the teacher's and the students' video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes, and the class sees no video. The page shows a notice meanwhile. Choose the fail mode before your first class, or move to a paid plan, which has no monthly limit.
- **Children.** If your students are children, follow the law where you operate on their data and their consent, and write terms of use.
- **Recordings.** purpleUMe does not record classes. If your school needs recordings, record them on your own server; [`go-recorder`](../go-recorder/) in this repository is a sample of a server-side recorder. Tell the class when you record.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **IP addresses.** On Vercel the visitor's address comes from the platform. Behind your own proxy, make sure it sets `X-Forwarded-For` and that clients cannot set it themselves.
- **The secrets.** Do not give the API key secret or the passcode a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` | Create `.env.local` with the secret and restart, or add it to the project's environment variables |
| `Set TEACHER_PASSCODE to at least 8 characters` | Add a passcode of 8 or more characters in the same place |
| `Add an Upstash Redis database` | On Vercel the classes need Redis: add Upstash under Storage in the project, and deploy again |
| `no class with this code` | Check the code, or the teacher ended the class. On your computer, classes are gone after a restart |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone (and, for the teacher, screen sharing) for the site in the browser |
| `did not get the message` after Allow to speak | The student was reconnecting. Press the button again |
| `limit_exceeded` | The room is full for your plan. See Room size above |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the in-memory store (class codes, who may speak, expiry, request limits) and of the name check.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).

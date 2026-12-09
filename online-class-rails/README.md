# Online class in Rails

The [online-class](../online-class/) example written as a Ruby on Rails application. A teacher starts a class and gives the students a code. Students join with their name and watch and hear the teacher, who can share their screen. Students raise a hand; the teacher lets one of them speak, and everyone sees and hears that student until the teacher stops them. There is a text chat, and purpleUMe checks every video and blurs or hides what it flags. Ruby has no purpleUMe SDK: a controller signs the tokens with Ruby's `openssl` and calls the REST API with `Net::HTTP`; the page joins with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), pinned by importmap.

**On the Pro plan, the free allowance and the beta credit cover about 52 hours of class a month during the beta** (a teacher and nine students, with the teacher's camera and screen moderated the whole time), and the free allowance alone about 26 hours after it. Every student on camera adds to the cost while they speak. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each moderated video: about 30 minutes or 5 hours of class with the teacher's camera and screen. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`config/routes.rb`](config/routes.rb) | The page, `GET /healthz`, and the endpoints the page calls under `/api` |
| [`app/controllers/api/classes_controller.rb`](app/controllers/api/classes_controller.rb) | `POST /api/teacher`, `/api/join`, `/api/token`, `/api/speak`, `/api/end`, `/api/leave` and `GET /api/me` |
| [`app/controllers/api/base_controller.rb`](app/controllers/api/base_controller.rb) | The settings check, `Cache-Control: no-store` and the rate limit of every endpoint |
| [`app/models/class_store.rb`](app/models/class_store.rb) | Classes, sessions and who may speak, in `Rails.cache` (Redis) |
| [`lib/purpleume/token.rb`](lib/purpleume/token.rb), [`lib/purpleume/client.rb`](lib/purpleume/client.rb) | The token signed with Ed25519 from the API key secret, and the REST calls (mute, message, close) |
| [`app/views/pages/show.html.erb`](app/views/pages/show.html.erb), [`app/javascript/application.js`](app/javascript/application.js) | The page for both sides: the teacher's camera, screen share, the students with Allow to speak, raising a hand, and the chat |
| [`test/`](test) | Tests of the token (against the SDKs' test vectors), the routes and the class store, with a made-up secret and a stand-in for purpleUMe's REST API |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with Puma, and the settings for Render (with Redis) and Railway |

## Run it

You need a purpleUMe account and Ruby 3.3 or later with Bundler. Redis is optional on your computer.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/online-class-rails
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and choose a passcode of 8 or more characters for `TEACHER_PASSCODE`. Install the gems and start the server:

   ```sh
   bundle install
   bin/rails server
   ```

4. Open http://localhost:3000, type the passcode under "Teach a class" and press **Start a class**. The page shows the class code and a link.
5. Open the link in a private window (or another browser), type a name and press **Join**. Press **Share screen** in the teacher's window, **Raise hand** in the student's window, and **Allow to speak** next to that student.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person.

The application needs no database and no JavaScript build: importmap serves `@purpleume/rtc` from [`vendor/javascript`](vendor/javascript). Without `REDIS_URL` the classes live in the memory of the one server process.

## How it works

1. **The teacher.** `POST /api/teacher` checks the passcode, which stands in for your sign-in, and starts a session: a random id in an HttpOnly, `SameSite=Lax` cookie, with the role and the class kept in `Rails.cache`. The server makes a class code, such as `K7MQ2D`, and a room name (`class-<uuid>`) that nobody types. `Rails.cache.write(..., unless_exist: true)` writes the class only when its code is free, so two classes never share one.
2. **Students.** `POST /api/join` takes only the code and a name. The server looks up the room and makes a random identity for the student (`s-<uuid>`), which others in the class see; the cookie stays private. The browser never picks a room or an identity.
3. **The token.** `POST /api/token` reads the session and calls `Purpleume::Token.mint` with the room, the identity, the name, `metadata`, `ttl: 600`, the grants and `moderation: true`. The teacher's grants allow `camera`, `microphone` and `screen`; a student's have `publish: false` until the teacher allows them to speak, so purpleUMe refuses anything they try to publish. All tokens have `message: true` for the chat. The token is an EdDSA JWT signed on this server with a key derived from the API key secret, as the [concepts page](https://purpleume.com/docs/concepts/) describes; the tests compare it with the SDKs' test vectors. The page passes the same route as `getToken`, so the SDK gets a new token when it reconnects.
4. **The page.** The layout loads the script with `javascript_importmap_tags`; [`config/importmap.rb`](config/importmap.rb) pins `@purpleume/rtc`. The script calls `Room.connect(token, { getToken, messages: true })`, publishes by role, and redraws the tiles after the room's events (`trackSubscribed`, `participantLeft` and others).
5. **Screen share.** `publishScreen()` publishes the screen as a second video track next to the camera. Students show it large, with the teacher's camera beside it. When the teacher stops sharing from the browser's own bar, the SDK unpublishes the track.
6. **Raising a hand.** The student's page sends a message with the topic `hand` to the teacher only (`room.sendMessage(payload, { topic: 'hand', to: 'teacher' })`).
7. **Allowing to speak.** A token's grants are fixed for the connection it opens. So `POST /api/speak` records the decision, lifts any server mute with `POST /v1/rooms/{room}/participants/{identity}/mute` (`muted: false` for the camera and the microphone), and sends the student a message with the topic `speak` with `POST /v1/rooms/{room}/messages`. The student's page leaves and joins again with a new token, which now allows the camera and the microphone, and publishes both. Messages from the server arrive without a sender, and the page acts only on those, so another student cannot fake one.
8. **Stopping.** Stop speaking records the decision, mutes the student's camera and microphone for the room (it takes effect at once, whatever the student's page does), and sends the same message, so the page joins again with a token that cannot publish. A mute set by the server can only be lifted by the server; until the page has rejoined, its Unmute button is disabled.
9. **Moderation.** Every token turns moderation on. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
10. **Ending.** End class removes the class first, so nobody gets a new token, then closes the room with `DELETE /v1/rooms/{room}`, which disconnects everyone.
11. **Limits.** Rails' `rate_limit` allows 120 requests a minute per IP address on `/api`, and 10 tries of the teacher's passcode per IP address in 10 minutes.

## Deploy it

The [`Dockerfile`](Dockerfile) installs the gems without the development ones, precompiles the assets, and runs Puma as user `app` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `online-class-rails/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, and asks for `PURPLEUME_API_SECRET` and `TEACHER_PASSCODE`.
- **Railway.** Create a service from this repository with the root directory `online-class-rails`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET` and `TEACHER_PASSCODE` in the service's variables. Give it a public domain.

## Before you go live

This example shows the mechanics. Running classes is your responsibility:

- **Redis.** Set `REDIS_URL` in production. Without it every process keeps its own classes. Give Redis the `noeviction` policy (the Render Blueprint does), so that classes are not dropped to make room.
- **Sign-in.** Replace the shared passcode with your own accounts for teachers (Rails' authentication generator, for example), and, if your classes are not open to anyone with the code, for students too. Keep the rule that the server decides the room and the identity.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is blurred or hidden for what it shows. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the teacher's and the students' video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes, and the class sees no video. Choose the fail mode before your first class, or move to a paid plan, which has no monthly limit.
- **Children.** If your students are children, follow the law where you operate on their data and their consent, and write terms of use.
- **Recordings.** purpleUMe does not record classes. If your school needs recordings, record them on your own server; [`go-recorder`](../go-recorder/) in this repository is a sample of a server-side recorder. Tell the class when you record.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **Proxies.** `request.remote_ip` trusts the `X-Forwarded-For` of the platform's proxy, so the rate limits count real addresses, and `config.assume_ssl` marks the cookie `Secure`. Behind your own proxy, add its address to `config.action_dispatch.trusted_proxies`.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.
- **The secret.** It stays in the server's environment and is never written into the page.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `Set TEACHER_PASSCODE to at least 8 characters` | Set a passcode of 8 or more characters in the same place |
| `PURPLEUME_API_SECRET is not an API key secret` in the log | Copy the whole secret, starting with `pum_sk_` |
| `Connection refused - connect(2) for 127.0.0.1:6379` in the log | `REDIS_URL` points at a Redis that is not running. Start it, or remove `REDIS_URL` on your computer |
| `no class with this code` | Check the code, or the teacher ended the class |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone (and, for the teacher, screen sharing) for the site in the browser |
| `did not get the message` after Allow to speak | The student was reconnecting. Press the button again |
| `limit_exceeded` | The room is full for your plan. See Room size above |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `too many requests, slow down` | More than 120 requests a minute, or 10 passcode tries in 10 minutes, from one address. Wait a little |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bundle install
bin/rails test
```

runs the tests with a made-up secret: the token against the SDKs' test vectors, the passcode and its rate limit, the room, identity, metadata and grants in the teacher's and the students' tokens, Allow to speak and Stop speaking (the mute and the message from the server), who may do that, ending the class, leaving, the settings check, and the class store, with the cache in memory and a stand-in for purpleUMe's REST API. They need neither Redis nor a purpleUMe account. [`ci.sh`](ci.sh) runs them, then builds the Docker image and checks `GET /healthz`.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [messages](https://purpleume.com/docs/messages/), [concepts](https://purpleume.com/docs/concepts/), [browser SDK](https://purpleume.com/docs/web-sdk/), [REST API](https://purpleume.com/docs/api/).

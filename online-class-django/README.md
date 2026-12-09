# Online class in Django

The [online-class](../online-class/) example written as a Django project. A teacher starts a class with a passcode and gets a class code. Students join with the code and their name, watch the teacher's camera and screen, raise a hand and chat. The teacher lets a student speak, and their camera and microphone come on for everyone; Stop speaking takes it back at once. Classes and students are rows in Django's database; the views mint tokens and call the REST API with the [`purpleume`](https://pypi.org/project/purpleume/) package, and the page joins with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) from a CDN.

**On the Pro plan, the free allowance and the beta credit cover about 52 hours of class a month during the beta** (a teacher and nine students, with the teacher's camera and screen moderated the whole time), and the free allowance alone about 26 hours after it. Every student on camera adds to the cost while they speak. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each moderated video: about 30 minutes or 5 hours of class with the teacher's camera and screen. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`classes/purpleume.py`](classes/purpleume.py) | The tokens: the teacher's, a listening student's and a speaking student's, all with moderation on |
| [`classes/views.py`](classes/views.py) | Starting a class (`/api/teacher`), joining (`/api/join`), `/api/me`, `/api/token`, letting a student speak (`/api/speak`), ending (`/api/end`) and leaving |
| [`classes/models.py`](classes/models.py) | `Classroom` (the code, the room name, six hours of life) and `Student` (the identity, the name, whether they may speak) |
| [`classes/web.py`](classes/web.py) | Request bodies, the passcode check and rate limits in Django's cache |
| [`classes/templates/classes/home.html`](classes/templates/classes/home.html) | The page, and the import map that pins the browser SDK and its hash |
| [`classes/static/classes/teacher.js`](classes/static/classes/teacher.js), [`student.js`](classes/static/classes/student.js) | The teacher's view (camera, screen share, students, Allow to speak, chat, End class) and a student's (raise a hand, chat, join again when allowed or stopped) |
| [`classes/static/classes/media.js`](classes/static/classes/media.js), [`app.js`](classes/static/classes/app.js) | Tiles, chat and the connect queue; the forms and going back into the class after a reload |
| [`classes/tests/test_classes.py`](classes/tests/test_classes.py) | Tests of the passcode, the codes, the session, the tokens, speaking, ending and the six hours |
| [`Dockerfile`](Dockerfile), [`start.sh`](start.sh), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container (Gunicorn, WhiteNoise for the page scripts), its start script, and the Render and Railway settings |

## Run it

You need Python 3.12 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment, create your `.env` file and the database:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/online-class-django
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   python manage.py migrate
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of 8 or more characters for `TEACHER_PASSCODE`, then start the server:

   ```sh
   python manage.py runserver
   ```

4. Open http://localhost:8000, type the passcode under **Teach a class** and press **Start a class**. The page shows the class code and a link.
5. Open the link in a private window (or another browser), type a name and press **Join**. Press **Raise hand**: the teacher sees it next to the name. Press **Allow to speak** on the teacher's page: the student's camera and microphone come on. Press **Share screen** on the teacher's page: the student sees the screen large.

Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `online-class-django/render.yaml`. Render asks for the API key secret and the teacher passcode, generates `DJANGO_SECRET_KEY`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. The service's host name is allowed automatically.

### On Railway

Create a service from this repository with the root directory `online-class-django`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `TEACHER_PASSCODE` and `DJANGO_SECRET_KEY` in the service's variables and give it a public domain; `RAILWAY_PUBLIC_DOMAIN` is allowed automatically.

## How it works

1. **The teacher.** The passcode is checked on the server and stands in for your sign-in. The view saves a `Classroom` with a class code, such as `K7MQ2D`, and a room name that nobody types. The teacher's token allows the camera, the microphone and the screen.
2. **Students.** A student sends only the code and a name. The view looks up the class, saves a `Student` with a random identity, and keeps the role, the code, the identity and the name in `request.session` under a new session key. The browser holds only Django's HTTP-only session cookie; it never picks a room or an identity, and the identity others see is not the session key.
3. **Watching.** A student's token has `publish=False`: they receive the teacher's video and audio, and can send chat messages, but purpleUMe refuses anything they try to publish.
4. **Screen share.** `publishScreen()` publishes the screen as a second video track next to the camera. Students show it large, with the teacher's camera beside it. When the teacher stops sharing from the browser's own bar, the SDK unpublishes the track.
5. **Raising a hand.** The student's page sends a message with the topic `hand` to the teacher only.
6. **Allowing to speak.** A token's grants are fixed for the connection it opens. So when the teacher presses Allow to speak, the view sets `Student.allowed` and sends the student a message with the topic `speak` with `rooms.send_message(..., to=[identity])`. The student's page leaves and joins again with a new token from `/api/token`, which now allows the camera and the microphone, and publishes both. Messages from the server arrive without a sender, and the page acts only on those, so another student cannot fake one; and the decision is in the token, so a page that joins again without it can still publish nothing.
7. **Stopping.** Stop speaking clears the flag, mutes the student's camera and microphone for the room with `participants.mute(..., muted=True)` (it takes effect at once, whatever the student's page does), and sends the same message, so the page joins again with a token that cannot publish. Until it has, the student's page shows the microphone as muted by the teacher: a mute set by the server can only be lifted by the server, and the SDK refuses to unmute it with `forbidden`.
8. **Moderation.** Every token turns moderation on. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
9. **Ending.** End class deletes the `Classroom` (and its students) first, so nobody gets a new token, then closes the room with `rooms.close`, which disconnects everyone. A class also ends by itself after six hours.
10. **CSRF and limits.** The page sets the `csrftoken` cookie and the scripts send it in the `X-CSRFToken` header. The endpoints count requests per session and per IP address in Django's cache. Starting a class allows 10 tries in 10 minutes per IP address, so the passcode cannot be guessed by trying.

Compared with the Next.js example: classes and students are in Django's database instead of memory or Upstash Redis, and the session is Django's instead of a random cookie pointing into the store. The page is plain JavaScript modules instead of React.

## Before you go live

This example shows the mechanics. Running classes is your responsibility:

- **Sign-in.** Replace the shared passcode with Django's own users for teachers, and, if your classes are not open to anyone with the code, for students too. Keep the rule that the server decides the room and the identity.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the teacher's and the students' video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes, and the class sees no video. The page shows a notice meanwhile. Choose the fail mode before your first class, or move to a paid plan.
- **Children.** If your students are children, follow the law where you operate on their data and their consent, and write terms of use.
- **Recordings.** purpleUMe does not record classes. If your school needs recordings, record them on your own server; [`go-recorder`](../go-recorder/) in this repository is a sample of a server-side recorder. Tell the class when you record.
- **The database.** SQLite in `data/` is for trying the example. On Render and Railway that file is lost on every deploy. Use PostgreSQL (or a persistent disk) for real classes.
- **One process.** The rate limits count in the memory of the one Gunicorn process that [`start.sh`](start.sh) starts. With more processes or machines, use Redis or the database as Django's cache.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **IP addresses.** On Render and Railway the example takes the visitor's address from `X-Forwarded-For`. Behind your own proxy, make sure it sets that header and that clients cannot set it themselves.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`. Behind Render or Railway, the example trusts `X-Forwarded-Proto` and marks the cookies `Secure`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` (or the service's variables) and restart |
| `Set TEACHER_PASSCODE to at least 8 characters` | Add a passcode of 8 or more characters in the same place |
| `no class with this code` | Check the code, or the teacher ended the class (or it was lost with the SQLite file on a deploy) |
| `The server answered 403.` | The CSRF check failed: reload the page. On a custom domain, add it to `DJANGO_ALLOWED_HOSTS` |
| `Bad Request (400)` on every page | The host name is not in `ALLOWED_HOSTS`: add it to `DJANGO_ALLOWED_HOSTS` |
| The page stays on "Loading...", and the console says `Failed to find a valid digest in the 'integrity' attribute` | The CDN file and the hash in `home.html` do not match. Copy both from this repository again |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone (and, for the teacher, screen sharing) for the site in the browser |
| `did not get the message` after Allow to speak | The student was reconnecting. Press the button again |
| `limit_exceeded` | The room is full for your plan. See Room size above |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret: the teacher passcode and its limit, class codes, names, the session, the tokens' room, identity, grants and moderation, letting a student speak and stopping them (mute and the server message), who may do that, ending the class, the six hours, leaving and the CSRF check. The REST client is replaced, so no request goes to purpleUMe. The page scripts have no unit tests here.

More: [documentation](https://purpleume.com/docs/), [messages](https://purpleume.com/docs/messages/), [moderation](https://purpleume.com/docs/moderation/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).

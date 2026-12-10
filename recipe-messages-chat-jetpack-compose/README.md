# Text chat in a Jetpack Compose call

A chat under the video of an Android call: everyone in the room types lines, and they arrive for everyone else in the call. The `ViewModel` connects with `ConnectOptions(messages = true)`, collects `room.messages` on the `chat` topic into a `StateFlow<List<ChatLine>>`, and sends with the suspend function `room.sendMessage`; Compose draws the lines in a `LazyColumn` and follows the newest one. Built on the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/); a small Node.js server in `server/` hands out connection tokens with the `message` grant.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-messages-chat-jetpack-compose%2Fserver&project-name=recipe-messages-chat-jetpack-compose&repository-name=recipe-messages-chat-jetpack-compose&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`Chat.kt`](app/src/main/kotlin/com/purpleume/examples/messageschat/Chat.kt) | `ChatLine`, the draft check (1 to 4096 bytes), the newest 200 lines, sending / sent / not sent, and when the composer is enabled |
| [`CallViewModel.kt`](app/src/main/kotlin/com/purpleume/examples/messageschat/CallViewModel.kt) | Joins with messages on, collects `room.messages` and `room.messagesState`, and sends with `room.sendMessage` |
| [`MainActivity.kt`](app/src/main/kotlin/com/purpleume/examples/messageschat/MainActivity.kt) | The join form, the video strip, the `LazyColumn` of lines and the composer with an IME send action |
| [`VideoView.kt`](app/src/main/kotlin/com/purpleume/examples/messageschat/VideoView.kt) | A track in an `AndroidView` with the SDK's `TextureViewRenderer` |
| [`TokenClient.kt`](app/src/main/kotlin/com/purpleume/examples/messageschat/TokenClient.kt) | Asks the token server for a token, and again when the SDK reconnects |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml) | Every version, exact: `com.purpleume:rtc` 0.1.0-beta.3 (messages since 0.1.0-beta.2), AGP 9.2.1, Compose BOM 2024.12.01 |
| [`server/api/token.js`](server/api/token.js) | `POST /api/token`: checks the passcode, the room and the name, and signs a token for the camera, the microphone and messages |
| [`server/server.mjs`](server/server.mjs), [`server/app.mjs`](server/app.mjs) | The same function in a small Node server with `GET /healthz`, for your computer and for Railway |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and the Railway settings |

## Run it

You need Android Studio (or JDK 17+ and the Android SDK), an emulator or a phone with Android 7.0 or later, Node.js 20.6 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-messages-chat-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open the `recipe-messages-chat-jetpack-compose` folder in Android Studio and run the `app` configuration on an emulator, or from a terminal:

   ```sh
   ./gradlew installDebug
   ```

   The emulator reaches the token server on your computer at `10.0.2.2:3001`, which is the default. For a phone on USB, run `adb reverse tcp:3001 tcp:3001` and put `tokenServer=http://127.0.0.1:3001` in `local.properties`.

4. Allow the camera and the microphone, enter your name and the passcode, and tap **Join**. Run the app on a second emulator with the same room, or join from a browser with the [`recipe-messages-chat-vanilla`](../recipe-messages-chat-vanilla) example (its `chat` topic is the same). Type a line and tap **Send**.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-messages-chat-jetpack-compose/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The server signs a token with `grants: { ..., message: true }`. Without the grant the participant can read but not send: `localParticipant.permissions.canSendMessages` is `false`, and the composer says so.
2. **Messages on.** `Room.connect(context, token, ConnectOptions(messages = true, getToken = ...))` opens a second WebSocket for messages next to the call. Whatever happens to it, the call goes on.
3. **When to send.** `room.messagesState` is a `StateFlow<MessagesState>`. `Room.connect` does not wait for it, so the composer is enabled only while it is `OPEN` and the token allows sending; `sendMessage` would throw `NOT_CONNECTED` otherwise.
4. **Receiving.** The view model collects `room.messages` (a `SharedFlow<RoomMessage>`, apart from `room.events`) in `viewModelScope`, keeps the `chat` topic, and appends a `ChatLine` with the sender's name (`message.participant?.name`), or **Server** when `from` is `null` (a message your server sent through the REST API).
5. **Sending.** `send` adds the line as **sending** and calls `room.sendMessage(text, topic = "chat")` in a coroutine. The result's `recipients` is how many participants the server queued it for; the line becomes **sent**, or **not sent** on a `PurpleumeException`. Your own lines do not come back through `room.messages`.
6. **Drawing.** The lines are an immutable list in a `StateFlow`, each with a stable `key` in `items()`, so a new line does not redraw the others. A `LaunchedEffect(lines.size)` scrolls to the newest one. The lines live in the view model, so they survive rotation and fold changes.

## Before you go live

- **History.** Messages are not stored: they reach whoever has messages open at that moment, and lines sent while the message connection reconnects are missed. Save the conversation through your server if people need it later.
- **What is checked.** Moderation checks video only. Chat text reaches the others as typed; filter it on your side if your app needs that.
- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room, who may send messages (`message`), and with which identity.
- **The server address.** Deploy `server/` and put its address in `local.properties` as `tokenServer=https://your-token-server.example` before you build. It ends up in `BuildConfig.TOKEN_SERVER`; put the address there, never the API key secret or the passcode.
- **Plain HTTP.** Only debug builds allow `http://`, and only to `10.0.2.2`, `127.0.0.1` and `localhost`. Your real server uses `https://`.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Could not reach the token server at ...` | Start `npm run dev` in `server/`. On a phone, use `adb reverse` and `local.properties` as in Run it, or deploy the server |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Set PURPLEUME_API_SECRET on the server` or `Set CALL_PASSCODE on the server` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| The composer stays on **Connecting the chat...** | The message connection is not open yet; it reconnects by itself. Check your network or run the [network test](https://purpleume.com/network-test/) |
| **Your token does not allow sending messages** | The token has `message: false`; see `server/api/token.js` |
| A line stays **not sent** | Run the app with `ConnectOptions(logLevel = LogLevel.DEBUG)` and read the `purpleume` tag in Logcat |
| Lines from a browser do not show | Send them on the `chat` topic |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of the chat (the draft limit in bytes, the newest lines, sending / sent / not sent, when the composer is enabled, its hints) and of the app's token request, and the tests of the token server (the passcode, the room and name checks, the seat, the `message` grant, `GET /healthz`). No request goes to purpleUMe. `bash ci.sh` runs both, plus a debug build.

More: [documentation](https://purpleume.com/docs/), [Android SDK](https://purpleume.com/docs/android-sdk/), [messages](https://purpleume.com/docs/messages/).

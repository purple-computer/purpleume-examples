# Writing an overview (catalog/overviews/<name>.json)

An overview is the page text of an example that has no code yet. It is published on
purpleume.com as `/examples/<name>/` (English) and `/ja/examples/<name>/` (Japanese),
and as Markdown for AI agents. Readers are developers deciding how to build this kind
of app. Write what is specific to this sample: its use case, its stack, the purpleUMe
calls it needs, and the order to build it in.

Check every file with `node catalog/check-overviews.mjs <name>` until it passes.

## Format

```json
{
  "name": "random-chat-sveltekit",
  "en": {
    "title": "How to build a random video chat app with SvelteKit",
    "description": "One sentence or two, 60-165 characters, plain, what you build and with what.",
    "keywords": ["random video chat sveltekit", "omegle clone svelte", "..."],
    "lede": "Two or three sentences: what the app does for its users and how purpleUMe fits.",
    "build": ["4-7 bullets: what the finished app does, concretely"],
    "flow": [
      { "from": "Browser (SvelteKit page)", "to": "Your SvelteKit server", "label": "asks to be matched" },
      { "from": "Your SvelteKit server", "to": "Browser (SvelteKit page)", "label": "room name and token" },
      { "from": "Browser (SvelteKit page)", "to": "purpleUMe", "label": "joins the room with the token" }
    ],
    "apis": [
      { "name": "AccessToken.mint", "doc": "/docs/server-sdks/", "use": "What this sample uses it for, one sentence." }
    ],
    "steps": ["5-8 steps, in build order, each one or two sentences"],
    "notes": ["1-3 short paragraphs: stack-specific points, limits that matter for this use case, what to decide"]
  },
  "ja": { "...same keys, written in Japanese...": "" }
}
```

- `flow` is drawn as a sequence diagram: at most 4 different boxes, 2-7 arrows. Use the
  same box names on every arrow. One box is usually `purpleUMe`.
- `apis[].doc` must be one of: /docs/, /docs/quickstart/, /docs/concepts/, /docs/web-sdk/,
  /docs/react-sdk/, /docs/react-native-sdk/, /docs/flutter-sdk/, /docs/android-sdk/,
  /docs/ios-sdk/, /docs/server-sdks/, /docs/join-from-server/, /docs/webhooks/, /docs/api/,
  /docs/moderation/, /docs/simulcast/, /docs/messages/, /docs/whip/, /docs/whep/,
  /docs/reconnection/, /docs/roadmap/, /pricing/, /network-test/.
- `ja.apis[].name` and `doc` are the same as in English; `use` is Japanese.
- No Markdown links, no URLs, no `{{...}}` in the text. Inline code with backticks is fine
  (`room.sendMessage`). Steps are plain sentences, not code blocks.
- English: at least 300 words across all fields. Japanese: at least 700 characters.
- The page adds the title, the free allowance sentence, the sign-up button, the related
  examples and the links to the docs by itself. Do not write about pricing amounts.

- `notesTitle` (optional, in both languages) names the notes section, for example
  "Before you move". Without it the section is "Before you build".

## Voice

- Facts, not praise. No "seamless", "powerful", "best", "easy", "simply", "honest".
- Do not write sentences about what does not exist yet for this sample ("coming soon",
  "code is not available", "準備中"). Describe how to build it.
- Do not repeat the same sentence frames across samples. Ports of the same use case must
  read differently: talk about how that stack does routing, server code, state, mobile
  permissions, deployment.
- Japanese: です・ます. Natural Japanese, not a translation (docs/internal/site-glossary-ja.md
  in purpleUme-go): no space between Japanese and Latin letters (`SvelteKitのサーバー`),
  "ルーム" for room, "参加者", "トラック", "接続トークン", "権限（grant）" the first time,
  "送信（publish）/受信（subscribe）" the first time, "無料枠", "Webhook", "モデレーション",
  "ぼかし", "ブロック". Error codes and API names stay in English.

## Facts about purpleUMe (use only these; do not invent APIs)

Rooms and tokens
- An app has rooms; people in a room are participants; they publish and subscribe tracks.
- Your server mints a connection token (a JWT signed with Ed25519, derived from the API key
  secret `pum_sk_...`). Node: `new AccessToken({ apiSecret }).mint({ room, identity, ttl,
  grants: { publish, subscribe, sources: ['camera','microphone','screen'], message } })`.
  Python, Go and PHP server SDKs have the same. Anything you omit from grants is allowed;
  a viewer is `publish: false`. `maxResolution` in the token: `audio`, `720p`, `1080p`
  (Business plan and up), `2160p` (Enterprise).
- Without an SDK (Ruby, Java, Kotlin, C#, Rust, Deno, Bun, Elixir, Workers): call
  `POST /v1/tokens` with the API key as Bearer, or sign the JWT locally following
  /docs/concepts/. Server SDKs exist for Node, Python, Go and PHP only.
- Room size by plan: Free 10 participants per room (100 at a time per project), Pro 25,
  Business 100. The page states the free allowance; do not write amounts.
- During the beta there is one region, global. Rooms are hosted on the cores in Fremont,
  California and Amsterdam (one room on one core), and participants join through connection
  points around the world. Do not write that rooms run only in Fremont.

Client SDKs
- Web `@purpleume/rtc`: `Room.connect(token, { getToken })`, `room.localParticipant.publishCamera()`,
  `publishMicrophone()`, `publishScreen()` (browser), `track.attach()`, `room.getStats()`,
  `room.disconnect()`. Events (`room.on(name, fn)`): `participantJoined`, `participantLeft`
  (with `reason`: `left`, `kicked`, ...), `trackPublished`, `trackSubscribed`,
  `trackUnsubscribed`, `trackMuted`, `trackPaused`/`trackResumed`, `message`, `moderation`,
  `trackModerationStatus`, `connectionQuality`, `reconnecting`, `reconnected`,
  `disconnected`, `limitExceeded`, `rateLimited`, `playbackBlocked`, `devicesChanged`.
  Errors are `PurpleumeError` with a `code`. `listRegions` and `measureRtt` measure before
  joining.
- React `@purpleume/react` (hooks and components), React Native SDK, Flutter SDK, Android SDK
  (Kotlin), iOS SDK (Swift). Expo needs a development build (native code).
- Screen share: Web and Android; iOS shares the app's own screen only (ReplayKit in-app);
  React Native and Flutter have no screen share. Screen share audio is not sent.
- Messages (chat, raised hands, reactions, transcripts, agent state): `room.sendMessage(payload,
  { topic, to })` and the `message` event; from the server `POST /v1/rooms/{room}/messages`
  (Node `sendMessage`, Python `send_message`, Go `client.Rooms.SendMessage`). Needs the
  `message` grant. Web, React, React Native, Android, iOS, Go and Python; the Flutter SDK has
  no messages.
- Reconnection: the SDK reconnects by itself and calls `getToken` for a fresh token.
- Simulcast: senders send several layers, each viewer gets the one its bandwidth allows.

From your server
- Rooms are never created through the API: a room starts when its first participant joins with a
  token for that room name and ends when the last one leaves. The app just picks the name.
- REST API: rooms (list active rooms, get an active room, close a room), participants (list, remove, remove with `ban`,
  mute a track), messages, usage, webhooks, `GET /v1/events` (catch up on missed events),
  moderation (`GET /v1/moderation/incidents`, `PATCH /v1/moderation/settings`), regions,
  tokens.
- A mute from the server (REST mute a track) holds for that identity and source until the
  room closes, even if they publish again or rejoin; only the server can unmute it.
- Webhooks (signed; verify the signature on the raw body, de-duplicate on the event id):
  `room.started`, `room.finished`, `participant.joined`, `participant.left`,
  `track.published`, `track.unpublished`, `moderation.flagged`, `moderation.unavailable`,
  `moderation.recovered`, `usage.free_tier_threshold`, `webhook.test`.
- Join from the server: a Go program (`rtc` package of the Go SDK) or a Python program
  (`purpleume[rtc]`) joins a room as a participant: hears and sees tracks, publishes
  audio/video, sends messages (Python `send_transcript` for captions). This is how AI voice
  agents, transcription, recording, HLS conversion and relays are built. Node.js has no
  server-side participant: Node examples use the browser or a Go/Python program for media.

Moderation
- Video only. Categories `sexual`, `violence`, `dangerous`. Actions `notify`, `blur` (the
  receiving SDK blurs the video), `block` and `disconnect` (done by the server). Modes
  `auto` and `fixed`. The SDK emits moderation events per track; `moderation.flagged`
  webhooks; incidents in the REST API.
- It does not detect CSAM and does not estimate age. Audio and chat moderation are on the
  roadmap: do not say they exist.

Media in and out
- WHIP ingest (beta): H.264 Constrained Baseline or VP8 video, Opus audio. OBS Studio,
  FFmpeg 8 `whip` muxer, GStreamer `whipsink`. RTSP cameras: FFmpeg re-encodes to H.264
  Constrained Baseline and sends WHIP.
- WHEP playback (beta): watch a room with plain WebRTC, GStreamer, small pages.

Not in the product (never say purpleUMe has these; when a sample needs one, the app builds it)
- Server-side recording or egress (record with your own Go/Python participant), managed HLS
  (a Go participant writes HLS), background blur or virtual backgrounds, CallKit /
  ConnectionService / push ringing (the app builds its ringing screen and push), a Unity or
  C#/Java client SDK, waiting rooms (the app mints the token only after admitting someone),
  breakout rooms (use several rooms), a report API (the app collects reports and bans with
  the REST API), audio or chat moderation, end-to-end encryption.

Words never to write
- HIPAA (in any sentence), SOC 2, "GDPR compliant", "safe for kids", "best", "fastest",
  "guaranteed", "unlimited", "100%", "lowest latency", "industry-leading", "world-class".
  Medical, legal and children's use cases: describe the call flow only;
  compliance is the builder's job and is not discussed. The one exception is the
  notice on the telehealth examples: its text is in catalog/notices.json, and
  `node catalog/readme.mjs` writes it into their README.md files. A new telehealth
  example is added to its list there, and nothing about it is written by hand.

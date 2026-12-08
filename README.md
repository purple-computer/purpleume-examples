# purpleUMe examples

Example applications for [purpleUMe](https://purpleume.com/), WebRTC rooms with video moderation built in.

Each folder is a complete application with its own README. The examples install the published SDKs: [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) for the browser, [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react), [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native), [`purpleume`](https://pub.dev/packages/purpleume) for Flutter, and the server SDKs [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) for Node.js, [`purpleume`](https://pypi.org/project/purpleume/) for Python, [`purpleume-go-sdk`](https://github.com/purple-computer/purpleume-go-sdk) for Go and [`purpleume/purpleume`](https://packagist.org/packages/purpleume/purpleume) for PHP.

| Example | What it shows |
| --- | --- |
| [`quickstart`](quickstart/) | A video call between two browser tabs: a token server in Node.js and one web page |
| [`obs-broadcast`](obs-broadcast/) | Broadcast from OBS Studio over WHIP, and watch in the browser with a token that cannot publish |
| [`nextjs`](nextjs/) | A video call in Next.js (App Router): a Client Component, a token Route Handler and a webhook receiver |
| [`random-chat`](random-chat/) | Random video chat with moderation: matching, Next, Report and text chat, ready to deploy to Vercel |
| [`live-stage`](live-stage/) | Live broadcast with audience participation: viewers raise a hand, the host brings them on stage and sends them back; go live from the browser or OBS, ready to deploy to Vercel |
| [`online-class`](online-class/) | An online class: a teacher with camera, microphone and screen share, students who watch, raise a hand and are allowed to speak, text chat, ready to deploy to Vercel |
| [`paid-consultation`](paid-consultation/) | Paid one-to-one video consultations: slots, Stripe Checkout (test mode), a room per booking that opens on time and closes at the end, ready to deploy to Vercel |
| [`dating-call`](dating-call/) | A drop-in 1:1 video call for a dating app: React components for ringing, Accept and Decline, the call, Report and moderation, with the server pieces in Next.js |
| [`react`](react/) | A video call between two browser tabs in React (Vite) with the hooks and components of `@purpleume/react` |
| [`flutter`](flutter/) | A video call in a Flutter app on Android and iOS with the `purpleume` package, and a local token server |
| [`react-native`](react-native/) | A video call in a React Native app on Android and iOS with `@purpleume/react-native`, and a local token server |
| [`python-fastapi`](python-fastapi/) | The quickstart video call with a Python (FastAPI) server: token endpoint, webhook receiver and tests |
| [`go`](go/) | The quickstart video call with a Go (net/http) server: token endpoint and webhook receiver in one binary |
| [`php`](php/) | The quickstart video call with plain PHP on the built-in web server: token endpoint and webhook receiver |
| [`webhooks`](webhooks/) | A webhook receiver on node:http: raw-body signature check, de-duplication on the event id, and catch-up from `GET /v1/events` |
| [`whep-viewer`](whep-viewer/) | Watch a room over WHEP with plain `RTCPeerConnection` and `fetch`, no SDK, with tokens that can only watch |
| [`python-voice-agent`](python-voice-agent/) | A voice agent in Python that joins a room from the server, listens and talks back: echo with no other service, or any OpenAI-style API |
| [`go-recorder`](go-recorder/) | A Go program on your server that joins a room and records each track to its own file, leaving out video that moderation conceals |
| [`wordpress-plugin`](wordpress-plugin/) | A WordPress plugin: a block and a shortcode that put a video room on any page, roles that publish or only watch, a settings page, a REST token route and a webhook receiver that fires WordPress actions |
| [`vanilla-cdn`](vanilla-cdn/) | A video call in one HTML file with no build step: `@purpleume/rtc` from jsDelivr with an import map and its hash, and one token function for Vercel or a small Node server |
| [`token-without-sdk`](token-without-sdk/) | Connection tokens without an SDK: `POST /v1/tokens` with curl, and local Ed25519 signing in Node, Python, Go, PHP, Ruby and C#, each checked against the SDK test vectors |
| [`random-chat-laravel`](random-chat-laravel/) | The random video chat in Laravel: matching under a cache lock, Next, Report, text chat and moderation, with the PHP SDK |
| [`random-chat-nuxt`](random-chat-nuxt/) | The random video chat in Nuxt: Nitro server routes for matching and Report, Vue components for the call, ready to deploy to Vercel |
| [`random-chat-react-native`](random-chat-react-native/) | The random video chat as a React Native app on Android and iOS, using the server of `random-chat` |
| [`expo`](expo/) | A video call in an Expo app with a development build, and a Vercel Function next to it that mints the token |
| [`support-widget`](support-widget/) | Video customer support pasted into any website with one script tag: a button in a Shadow DOM, a queue, and an agent console that answers |
| [`moderation-admin`](moderation-admin/) | An admin console for moderation: incidents, live rooms and their participants, remove and ban, and the project's moderation settings |
| [`fortune-telling`](fortune-telling/) | Pay-per-minute video readings: a card hold with Stripe Checkout, minutes counted from `participant.joined` and `participant.left` webhooks, and capture at the end |
| [`webrtc-to-hls`](webrtc-to-hls/) | A Go participant that turns one speaker in a room into HLS with ffmpeg, served with a player page for large audiences |

Documentation: https://purpleume.com/docs/

## License

[Apache License 2.0](LICENSE)

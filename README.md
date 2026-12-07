# purpleUMe examples

Example applications for [purpleUMe](https://purpleume.com/), WebRTC rooms with video moderation built in.

Each folder is a complete application with its own README. The examples install the published SDKs, [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) for the browser and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) for Node.js.

| Example | What it shows |
| --- | --- |
| [`quickstart`](quickstart/) | A video call between two browser tabs: a token server in Node.js and one web page |
| [`obs-broadcast`](obs-broadcast/) | Broadcast from OBS Studio over WHIP, and watch in the browser with a token that cannot publish |
| [`nextjs`](nextjs/) | A video call in Next.js (App Router): a Client Component, a token Route Handler and a webhook receiver |
| [`random-chat`](random-chat/) | Random video chat with moderation: matching, Next, Report and text chat, ready to deploy to Vercel |

Documentation: https://purpleume.com/docs/

## License

[Apache License 2.0](LICENSE)

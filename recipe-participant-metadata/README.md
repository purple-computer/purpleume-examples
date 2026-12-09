# Names and roles from the token, in Node.js

A video call page where every tile and every row of the participant list shows a name, a title and a role badge (Host, Guest, Viewer), read from what the server wrote into each participant's token. [`api/token.js`](api/token.js) decides the role, builds the identity as `<role>:<user id>` (`host:u_3k9x2m7q4w1a`), puts the display name in `name` and a title in `metadata`, and gives grants that follow the role: hosts may also share their screen and send messages, viewers only watch. Every client in the room receives the identity, the name and the metadata of the others, so the page needs no lookup.

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. A viewer counts as a participant too. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-participant-metadata&project-name=recipe-participant-metadata&repository-name=recipe-participant-metadata&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20host%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and a host passcode. On Vercel, the files in `public/` are static and `api/token.js` is a function at `/api/token`.

| File | What it does |
| --- | --- |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the role (a host needs `HOST_PASSCODE`), builds the identity, mints the token with the name, the metadata and the grants of the role |
| [`public/people.js`](public/people.js) | Reads the role and the user id from an identity, the title from the metadata, and sorts hosts, guests and viewers |
| [`public/index.html`](public/index.html) | The call page: tiles with a label and a badge, and the participant list |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the page and calls the same function |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-participant-metadata
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `HOST_PASSCODE` of at least 12 characters, and start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in three windows and join the same room: one as **Host** with the passcode and a title such as `Teacher`, one as **Guest**, one as **Viewer**. Use headphones or mute the speakers, or the windows will feed back. Each tile shows the badge, the name and the title; the list on the right shows the host first, then the guest, then the viewer, who has no tile because a viewer's token cannot publish.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-participant-metadata`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **The role is decided on the server.** The page asks for a role, and `api/token.js` checks it: a host must send `HOST_PASSCODE`, which stands in for your sign-in. The identity is built from that role and a user id made on the server; an `identity` sent by the page is ignored.
2. **Three fields of the token.** `mint({ room, identity, name, metadata, grants, ttl: 600 })`. The identity is `<role>:<user id>`, within the characters an identity allows (`A-Z a-z 0-9 _ . : @ -`, up to 128). `name` is the display name, `metadata` a JSON string with the title (up to 1,024 characters).
3. **Grants per role.** `GRANTS.host` publishes camera, microphone and screen and may send messages, `GRANTS.guest` publishes camera and microphone, `GRANTS.viewer` has `publish: false`. Every field is written out, because a token without grants allows everything.
4. **The page reads them.** Each SDK participant has `identity`, `name` and `metadata` from its token. `describe()` in `people.js` turns them into a badge, a name and a title; `sortPeople()` orders the list. An identity that is not `<role>:...`, such as a WHIP encoder of the same project, is shown without a badge.
5. **Reconnecting.** The first answer carries a "seat": the identity with an HMAC of it and the room. When the SDK reconnects, `getToken` sends it back and gets a token for the same identity, so also the same role, whatever the form says now.
6. **Webhooks too.** `participant.joined` and `participant.left` carry the same identity, name and metadata, so your attendance records can take the user id and the role from the identity without a lookup.

## Before you go live

- **No personal data in the identity or the metadata.** Everyone in the room and every webhook receives them. Use your own opaque user id, not an email address, and keep the metadata to what everyone may see.
- **Roles from your database.** Replace the passcode with the signed-in user's role in your own records, and the random user id with theirs.
- **The same user twice.** An identity is unique within a room: a second join with the same identity replaces the first connection. If a user may join from a phone and a laptop at once, add a device suffix (`host:u_812:phone`) and drop it when you read the user id.
- **A change during the call.** The token's name, metadata and grants are fixed when it is minted. To promote a guest to host, let them rejoin with a new token.
- **Moderation and limits.** The grants decide who may publish. To take someone out, use `participants.remove` from your server (see [recipe-kick-participant-node](../recipe-kick-participant-node/)).

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` or `Set HOST_PASSCODE ...` | Add the value to `.env` or to the project's environment variables, and restart |
| `host passcode required` | Type `HOST_PASSCODE` in the host passcode field |
| `room: 3 to 40 lowercase letters, digits or dashes` | Change the room name |
| `too many requests, slow down` | More than 10 joins a minute from one address. Wait a minute |
| A tile shows no badge | That participant's identity was not made by this server, for example a token minted elsewhere in the same project |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the token function with a made-up secret: a guest's identity, name, metadata and grants, a viewer who cannot publish, a host who needs the passcode, an identity from the page that is ignored, a seat that keeps the identity and the role and is refused for another room or a changed identity, bad input, the request limit, and the page's reading of identities, titles and the sort order. No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [server SDKs](https://purpleume.com/docs/server-sdks/), [web SDK](https://purpleume.com/docs/web-sdk/).

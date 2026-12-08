# Remove a participant from a room, from Node.js

A host takes someone out of a call. The **Remove** button on the host's page asks a small Node.js function; the function checks that the caller is a host of that room, then removes the participant with `participants.remove` of `@purpleume/server`. The removed person sees that the host removed them, and everyone else sees them leave with the reason `kicked`.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-kick-participant-node&project-name=recipe-kick-participant-node&repository-name=recipe-kick-participant-node&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20host%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and a host passcode. On Vercel, `public/index.html` is a static file and each file in `api/` is a function.

| File | What it does |
| --- | --- |
| [`api/remove.js`](api/remove.js) | `POST /api/remove`: checks that the caller is a host of the room, then calls `participants.remove` |
| [`api/token.js`](api/token.js) | `POST /api/token`: a token for a guest, or for a host when the host passcode is right |
| [`lib/seat.js`](lib/seat.js) | The "seat": the caller's identity with an HMAC, so the server knows who asks without a database |
| [`public/index.html`](public/index.html) | The call page: a **Remove** button on everyone's tile for hosts, and what each side sees after a removal |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the page and calls the same functions |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-kick-participant-node
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `HOST_PASSCODE` of at least 12 characters, and start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window, type a name and the host passcode, and click **Join**. Open it again in a private window and join the same room without the passcode. Use headphones or mute the speakers, or the two windows will feed back.
5. In the host's window, click **Remove** on the guest's tile.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-kick-participant-node`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **Who is the host.** `/api/token` makes a new identity for each join: `host-<uuid>` when the request carries the right `HOST_PASSCODE`, `guest-<uuid>` otherwise. The token allows the camera and the microphone, and its metadata says the role so other pages could show it.
2. **The seat.** With the token comes a seat: the identity and an HMAC of it and the room, made with the API key secret. The page sends it back to get a new token when the SDK reconnects (`getToken`) and with every **Remove**. Only this server can make a seat, so a guest cannot claim to be a host, and a host seat of one room does nothing in another.
3. **The check.** `/api/remove` takes the room, the identity to remove and the seat. It answers 403 unless the seat is a host's for this room, and 400 when hosts try to remove themselves. Only then does it call `purpleume().participants.remove(room, identity)`, with the API key secret that never leaves the server, and log who removed whom.
4. **The removed person.** Their SDK gets `disconnected` with the reason `kicked` and does not reconnect. The page shows "The host removed you from this room" and stays on the join form.
5. **Everyone else.** `participantLeft` arrives with `reason: 'kicked'`. The page removes the tile and says the host removed that person. The host's page does not remove the tile on the response; the event does it for every page at once.

## Removing is not banning

`participants.remove` without `ban` disconnects the person now and nothing more. A token they still hold lets them join again at once, and in this example anyone can also get a new guest token. To keep someone out, remove them with `{ ban: true }` and keep your own list of who may not get a token: see [recipe-ban-participant-node](../recipe-ban-participant-node/).

## Before you go live

- **Your sign-in.** The passcode stands in for your own users. Store who hosts each room when your app picks the room name, check it with your session in `api/remove.js`, and take identities from your user ids instead of making new ones.
- **An audit trail.** `api/remove.js` writes who removed whom to the log. Keep it in your database with the time and, if you ask for one, the reason.
- **The request limits.** The limits are counted in memory. On Vercel each instance counts for itself, so they slow a script down but do not stop one. Add your platform's rate limiting or a shared store.
- **IP addresses.** On Vercel the client's address comes from the platform. `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Railway's does.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` or `Set HOST_PASSCODE ...` | Add the value to `.env` or to the project's environment variables, and restart |
| `wrong host passcode` | Type the passcode exactly; leave the field empty to join as a guest |
| `Could not remove: only a host of this room can remove people` | You joined without the passcode, or in another room. Leave and join again as host |
| `Could not remove: not in the room` | The person had already left |
| `Could not remove: unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `too many requests, slow down` | Wait a minute. Wrong passcodes count more: 5 tries in 10 minutes per IP address |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the two functions with a fake `fetch`: guests and hosts get the right identity and grants, a wrong passcode is refused, a guest seat or a host seat of another room cannot remove, a host cannot remove themself, and a host's removal sends `DELETE /v1/rooms/<room>/participants/<identity>` without `ban`. No request goes to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [reconnection and disconnect reasons](https://purpleume.com/docs/reconnection/).

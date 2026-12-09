# Invite people to a video call by email

The organizer types a few addresses and everyone gets an email with their own join link and a calendar file. The link carries a value signed by your server that names the invite and the room, so opening it needs no account. The join page shows the meeting first and mints the purpleUMe token only when the person clicks **Join**, so a mail scanner that opens the link creates no participant. The organizer sees who attended and who is in the room, and can revoke an invite, which also removes that person from the call.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. Your mail provider bills the emails. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=email-invites&project-name=email-invites&repository-name=email-invites&env=PURPLEUME_API_SECRET,HOST_PASSCODE,APP_URL,SMTP_URL,MAIL_FROM,PURPLEUME_WEBHOOK_SECRET,UPSTASH_REDIS_REST_URL,UPSTASH_REDIS_REST_TOKEN&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20an%20organizer%20passcode%2C%20the%20app's%20address%2C%20your%20SMTP%20server%20and%20sender%2C%20the%20webhook%20signing%20secret%20and%20an%20Upstash%20Redis%20database&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Femail-invites%23run-it)

The button copies this folder to your GitHub account and asks for the values below. On Vercel, set `APP_URL` to the address Vercel gives the project, and add an [Upstash](https://upstash.com/) Redis database: each function instance has its own memory, so without it a revoke on one instance would not be seen by another. If you have not added the webhook endpoint yet, put any placeholder in `PURPLEUME_WEBHOOK_SECRET` and replace it later.

| File | What it does |
| --- | --- |
| [`api/join.js`](api/join.js) | `POST /api/join`: checks the link's signature, expiry and revocation, then mints a token whose identity is the invite id |
| [`api/invites.js`](api/invites.js) | `POST /api/invites`: organizer only; one invite, one signed link and one email per address. `GET`: the invites of a room and who is in it now (`participants.listAll`) |
| [`api/revoke.js`](api/revoke.js) | `POST /api/revoke`: marks the invite revoked and removes the person from the room with `participants.remove(..., { ban: true })` |
| [`api/invitation.js`](api/invitation.js) | `POST /api/invitation`: the meeting and the invitee's name for the join page, without a token |
| [`api/webhook.js`](api/webhook.js) | `POST /api/webhook`: checks the signature on the raw body; `participant.joined` marks the invite attended |
| [`lib/links.js`](lib/links.js) | Signing and checking the link value; the identity `inv-<invite id>` |
| [`lib/mail.js`](lib/mail.js), [`lib/ics.js`](lib/ics.js) | The email (text and HTML, the time in the organizer's time zone) through SMTP with nodemailer, and the `.ics` file |
| [`lib/store.js`](lib/store.js) | The invites, in Upstash Redis or in memory |
| [`public/index.html`](public/index.html) | The organizer page: passcode, room, title, time, addresses, the list with **Revoke** |
| [`public/join.html`](public/join.html) | The join page: reads the link from the fragment, shows the meeting and a camera preview, joins on **Join** |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the pages and calls the same functions |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later, a purpleUMe account and an SMTP server: your mail provider's (SES, Postmark, Resend, SendGrid and most others offer one), or a local test server such as Mailpit that catches every message.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/email-invites
   npm install
   cp .env.example .env
   ```

3. In `.env`, put the secret as `PURPLEUME_API_SECRET`, choose a `HOST_PASSCODE` of at least 12 characters, and set `SMTP_URL` and `MAIL_FROM`. With Mailpit on your computer, `SMTP_URL=smtp://127.0.0.1:1025` and its web page at http://localhost:8025 shows the emails. Then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type the passcode, choose a start time within the next 15 minutes, put two addresses in the box and click **Send invitations**.
5. Open the link of each email in its own browser window (one private). Each page shows the meeting and your camera; click **Join** in both. The organizer page shows both invitees in the room. Click **Revoke** for one: that window leaves the call, and the link no longer works.

Attendance needs purpleUMe to reach `/api/webhook`: deploy the folder (or run a tunnel to port 3000), add `https://<your-host>/api/webhook` as an endpoint in the dashboard with the event `participant.joined`, and set `PURPLEUME_WEBHOOK_SECRET` to the `whsec_...` it shows.

### On Railway

Create a service from your copy of this repository and set its root directory to `email-invites`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set the values of `.env`, with `APP_URL` set to the service's public domain, and `TRUST_PROXY=1`. One instance keeps the invites in memory; set the Upstash values when you run more than one, or to keep invites across restarts.

## How it works

1. **The link.** For each address, `POST /api/invites` stores an invite (room, title, time, address, name) and signs `{ id, room, exp }` with an HMAC whose key is derived from the API key secret. The link is `APP_URL/join.html#i=<value>`. The value is in the fragment, which browsers do not send to servers, so it stays out of access logs, and the join page removes it from the address bar at once.
2. **The email.** `lib/mail.js` sends a plain-text and an HTML part with the time in the organizer's time zone, and an `.ics` attachment (`icalEvent` in nodemailer) with the link, so it lands in any calendar. An address the SMTP server refuses is marked **not sent**; the others go out.
3. **Opening the link.** The join page posts the value to `/api/invitation`, which checks it and returns the title, the time and the name. No token yet: mail security scanners open links before people do, and a visit must not create a participant.
4. **Joining.** **Join** posts the value to `/api/join`. It checks the signature, the expiry (the end of the meeting plus a day) and that the invite was not revoked, and opens the room 15 minutes before the start. The token's identity is `inv-<invite id>`, not the address: identities appear in webhooks and logs, and your database still knows who it is. The page passes the same request as `getToken`, so a reconnect works while the invite is valid.
5. **Who is there.** `GET /api/invites?room=...` lists the room's participants with `participants.listAll` and marks each invite that is in the room. `participant.joined` webhooks mark an invite as attended.
6. **Revoking.** `POST /api/revoke` marks the invite revoked and calls `participants.remove(room, identity, { ban: true })`. The person's page receives `disconnected` with `kicked` or `banned`; the ban also keeps the token they still hold from bringing them back, and `/api/join` gives no new one.

## Before you go live

- **Deliverability.** Send from a domain with SPF, DKIM and DMARC set up at your mail provider, or invitations land in spam. Handle bounces and complaints with your provider's own webhook and show them next to each invite.
- **Forwarded links.** A link works for whoever has it until it expires or is revoked. For meetings where that matters, ask the person to sign in on the join page and check that the account matches the invited address before minting.
- **Your sign-in.** The passcode stands in for your organizers' accounts. Check the organizer's session in `lib/host.js`, and decide which rooms each organizer may invite to.
- **The key of the links.** It is derived from the API key secret, so a new API key makes every open link invalid. Give the links a secret of their own if keys rotate more often than meetings happen.
- **Limits.** One request sends at most 20 invitations, one after another. For larger lists, put the sending in a queue.
- **Storage.** In memory, invites are lost at a restart and differ between instances. Use Upstash Redis (or your database) everywhere but on your own computer.
- **IP addresses.** On Vercel the client's address comes from the platform. `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Railway's does.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ... on the server` | Add the value to `.env` or to the project's environment variables, and restart |
| `organizer passcode required` | The passcode is wrong. Type it again |
| All invitations say **not sent** | Check `SMTP_URL` (host, port, user and password) and `MAIL_FROM`; the server's log has the SMTP error |
| The email arrives without a calendar entry | Some mail apps show the `.ics` as an attachment only; opening it adds the event |
| `not an invite link` | The link was cut or changed (some mail apps wrap long links), or the API key secret changed since it was sent |
| `this invite was revoked` / `this invite no longer exists` | The organizer revoked it, or the server lost it: in memory, invites are gone after a restart |
| `The room opens at ...` | The link works from 15 minutes before the start time |
| Attended stays `-` | Check the endpoint's recent deliveries in the dashboard. `400 invalid signature` means `PURPLEUME_WEBHOOK_SECRET` is not that endpoint's secret |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests with a local fake SMTP server and a fake `fetch` for the REST API and Upstash: signed links (a changed or expired one is refused), the calendar file (escaping, folding, times), the organizer passcode before any email, the input checks, one email per address with its own link, the organizer's time zone and the `.ics`, an address the SMTP server refuses, the invitation without a token, the token's identity, name and grants with no address in it, a link too early, the list with who is in the room, revoking with a ban and the dead link, the webhook's signature check and attendance, and the Upstash store. No request goes to purpleUMe or to a mail provider.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [webhooks](https://purpleume.com/docs/webhooks/), [browser SDK](https://purpleume.com/docs/web-sdk/).

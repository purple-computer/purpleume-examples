# Auth.js session check in a video token route

A Next.js App Router app that signs people in with [Auth.js](https://authjs.dev/) (NextAuth v5) and mints a purpleUMe token only after two checks in the token route: `auth()` returns a session, and the user has an access row for the room. The user's Auth.js id becomes the identity in the room, and the row decides whether they may send camera and microphone or only watch. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server), [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react) and [`next-auth`](https://www.npmjs.com/package/next-auth).

**On the Pro plan, the free allowance and the beta credit cover about 460 hours of three-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 230 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=authjs&project-name=authjs&repository-name=authjs&env=PURPLEUME_API_SECRET,AUTH_SECRET,DEMO_PASSCODE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%2C%20a%20random%20AUTH_SECRET%20for%20Auth.js%2C%20and%20a%20password%20of%2012%20or%20more%20characters%20for%20the%20demo%20users&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Fauthjs%23run-it)

The button copies this folder to your GitHub account and asks for three values. [`render.yaml`](render.yaml) deploys the same app to Render, with `AUTH_SECRET` generated and `AUTH_TRUST_HOST` set.

| File | What it does |
| --- | --- |
| [`app/api/rooms/[room]/token/route.ts`](app/api/rooms/[room]/token/route.ts), [`lib/purpleume.ts`](lib/purpleume.ts) | The token route: `auth()`, then `tokenFor`, which answers 401 without a session, 404 for an unknown room, 403 without an access row, and mints otherwise |
| [`auth.ts`](auth.ts) | Auth.js: the Credentials provider for the demo users, GitHub when `AUTH_GITHUB_ID` is set, JWT sessions, and the session callback that puts the user id on `session.user` |
| [`lib/access.ts`](lib/access.ts) | The rooms and who may join each one, and with `publish` or watch only (your `room_access` table) |
| [`lib/users.ts`](lib/users.ts) | The demo users and the `authorize` function of the Credentials provider |
| [`app/actions.ts`](app/actions.ts), [`app/sign-in.tsx`](app/sign-in.tsx) | Sign-in and sign-out as Server Actions, and the sign-in form |
| [`app/rooms/[room]/page.tsx`](app/rooms/[room]/page.tsx), [`app/rooms/[room]/call.tsx`](app/rooms/[room]/call.tsx) | The room page: sign-in, refusal or the call; the call with `RoomProvider` and a sign-in link when the session has ended |
| [`app/api/auth/[...nextauth]/route.ts`](app/api/auth/[...nextauth]/route.ts) | Auth.js's own routes |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create `.env.local`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/authjs
   npm install
   cp .env.example .env.local
   npx auth secret
   ```

   `npx auth secret` writes a random `AUTH_SECRET` to `.env.local`.
3. In `.env.local`, put the purpleUMe secret as `PURPLEUME_API_SECRET` and choose a `DEMO_PASSCODE` of 12 or more characters: the password of the three demo users.
4. `npm run dev`, open http://localhost:3000/rooms/design-review, sign in as `ada@example.com` with the passcode and press **Join**.
5. In a private window, open the same address, sign in as `bob@example.com` and join: you see each other. In a third window, `cyd@example.com` joins the same room watch-only, and gets "has no access to this room" at http://localhost:3000/rooms/board.

To try GitHub as well, create an OAuth app with the callback URL `http://localhost:3000/api/auth/callback/github`, put its id and secret in `AUTH_GITHUB_ID` and `AUTH_GITHUB_SECRET`, and add your GitHub e-mail address to `ROOM_ACCESS` in [`lib/access.ts`](lib/access.ts).

## How it works

1. **Auth.js.** [`auth.ts`](auth.ts) exports `auth`, `handlers`, `signIn` and `signOut`. Sessions use the JWT strategy: an encrypted cookie, signed with `AUTH_SECRET`, without a database. The `session` callback copies the token's subject (the user id) onto `session.user.id`, so the token route has a stable identity whatever the provider.
2. **Signing in.** The forms call Server Actions that call `signIn('credentials', ...)` or `signIn('github', ...)` and go back to the page the user came from. A wrong password is an `AuthError`, which sends the form back with a message.
3. **The token route.** `POST /api/rooms/<room>/token` calls `auth()`, which reads the session from the cookie, and passes `session.user` to `tokenFor`. No session is 401, an unknown room 404, and no access row for the user's e-mail and the room 403. Then it signs a token locally with `AccessToken.mint`: room `room-<id>`, identity `user-<Auth.js id>`, the user's name, valid for ten minutes, and the grants of the row: `publish: true` with camera and microphone, or `publish: false` to watch. The browser sends neither the room's rules nor an identity.
4. **The room page.** A Server Component calls `auth()` and the access list, and shows the sign-in form, a refusal, or the call. The call is a Client Component with `RoomProvider`, whose `getToken` calls the token route, at the start and again when a reconnect needs a fresh token. If the session has ended by then, the route answers 401, `getToken` throws, and the page shows a link to sign in again instead of an error code.

## Before you go live

- **Your providers and your database.** Replace the Credentials provider and its demo users with the providers you use, add the Auth.js adapter for your database, and move `ROOM_ACCESS` to a `room_access` table keyed by the user id. Keep both checks in the token route.
- **Revocation.** With JWT sessions, signing a user out elsewhere does not end the cookie they already hold until it expires (eight hours here). If revoking access must stop calls at once, use the database session strategy, remove the user from live rooms with `participants.remove` of `@purpleume/server`, and keep the token's ten-minute lifetime so a reconnect meets the check soon.
- **Middleware.** Next.js middleware may run on the edge runtime, where database adapters do not work. Keep the room check in the token route, which runs on Node.js.
- **Behind a proxy.** On Render or your own server, set `AUTH_TRUST_HOST=true` so Auth.js builds its URLs from the `Host` header. Vercel needs nothing.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give `PURPLEUME_API_SECRET`, `AUTH_SECRET` or the provider secrets a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| A server error on sign-in, and `MissingSecret` in the log | Set `AUTH_SECRET` (`npx auth secret`) |
| `UntrustedHost` in the log | Set `AUTH_TRUST_HOST=true` on hosts other than Vercel |
| `Set DEMO_PASSCODE (12 or more characters, see .env.example).` | Add the demo users' password in the same place |
| `Wrong e-mail or password.` | Use one of the demo addresses and the value of `DEMO_PASSCODE` |
| `... has no access to this room` | Add a row for that e-mail address and room in `lib/access.ts` |
| `Your session has ended.` | The session expired or you signed out; sign in again |
| `unauthorized` | Check that the purpleUMe secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the Credentials provider's `authorize` (the demo users, a wrong password), the access list, and `tokenFor`: 401 without a session or without a user id, 404, 403 without a row, and for a token the room, the identity from the Auth.js id, the name, the lifetime and the grants of a row with and without `publish`. No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [Auth.js](https://authjs.dev/getting-started).

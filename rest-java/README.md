# Support desk calls with the REST API, in Java (Spring Boot)

A support desk opens a video call when a ticket needs one: the agent clicks **Start video**, the customer gets a link, a supervisor can see who is in the call and remove someone, and the room is closed when the ticket is resolved. This Spring Boot 4 app owns that life cycle with the purpleUMe REST API: [`PurpleumeRooms.java`](src/main/java/com/example/supportdesk/PurpleumeRooms.java) wraps it with Spring's `RestClient` (there is no purpleUMe SDK for Java), and a `@Scheduled` job closes calls the agent has walked away from. The page uses the browser SDK from a CDN.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`PurpleumeRooms.java`](src/main/java/com/example/supportdesk/PurpleumeRooms.java) | The REST client: `POST /v1/tokens`, list rooms and participants (every page), remove with or without `?ban=true`, close a room; error bodies become `PurpleumeApiException` with the API's code |
| [`TicketController.java`](src/main/java/com/example/supportdesk/TicketController.java) | Open a ticket, **Start video** (the agent's token and the customer's link), the customer's token, the supervisor's list and **Remove**, **Resolve**, `/healthz` |
| [`StaleRoomCloser.java`](src/main/java/com/example/supportdesk/StaleRoomCloser.java) | The `@Scheduled` job: closes a ticket room where no agent has been for 15 minutes |
| [`Tickets.java`](src/main/java/com/example/supportdesk/Tickets.java) | The tickets (in memory, in place of your helpdesk), their rooms, and the signed customer links |
| [`PurpleumeProperties.java`](src/main/java/com/example/supportdesk/PurpleumeProperties.java), [`application.properties`](src/main/resources/application.properties) | The settings as a `@ConfigurationProperties` record, read from environment variables |
| [`static/index.html`](src/main/resources/static/index.html) | The page: the agent's and supervisor's forms, or the customer's **Join** when opened with a link |
| [`src/test/`](src/test/java/com/example/supportdesk/) | JUnit: the whole app on a random port, and the scheduled job with a clock the test moves, both against a stand-in for the REST API |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | The container, the Render Blueprint, the Railway settings, and the checks CI runs |

## Run it

You need JDK 21 and a purpleUMe account. The Maven wrapper (`./mvnw`) downloads Maven itself.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the app with the secret and two passcodes of 12 or more characters in the environment:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/rest-java
   cp .env.example .env      # then fill in the values
   set -a; . ./.env; set +a  # PowerShell: $env:PURPLEUME_API_SECRET = "pum_sk_..."; $env:AGENT_PASSCODE = "..."
   ./mvnw spring-boot:run    # Windows: mvnw.cmd spring-boot:run
   ```

3. Open http://localhost:8080, type the agent passcode and your name, and click **Open a ticket and start video**. The page joins the call and shows the customer's link.
4. Open the link in a private window and click **Join the call**. Use headphones or mute the speakers, or the windows will feed back.
5. In a third window, type the supervisor passcode and the ticket id, and click **Who is in the call**: the agent and the customer are listed, with **Remove** and **Remove and ban**. Click **Resolve the ticket** in the agent's window to end the call for everyone.

### On Render or Railway

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `rest-java/render.yaml`; Render asks for the three values, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. On Railway, create a service from the repository with the root directory `rest-java`, and add `PURPLEUME_API_SECRET`, `AGENT_PASSCODE` and `SUPERVISOR_PASSCODE` as variables; [`railway.json`](railway.json) selects the Dockerfile and the health check.

## How it works

1. **The REST client.** `PurpleumeRooms` builds one `RestClient` with the base URL, a request initializer that puts the API key secret in `Authorization: Bearer`, connect and read timeouts on the JDK `HttpClient`, and a status handler that turns the API's error body, `{"error": {"code", "message", "requestId"}}`, into a `PurpleumeApiException`. JSON goes to and from Java records.
2. **A room per ticket.** **Start video** names the room `ticket-<id>`. Nothing is created at purpleUMe: the room starts when the agent joins with a token for that name, and ends when the last one leaves or the server closes it.
3. **Tokens by role.** The agent's token comes from `POST /v1/tokens` with the identity `agent-<ticket>`, a ten-minute ttl and camera, microphone and screen, so the agent can show a setting. The customer's has `customer-<ticket>` and camera and microphone only. `message: false` for both, because the page has no chat. The page passes `getToken`, which asks the same endpoint again when the SDK reconnects.
4. **The customer's link.** It is `/#c=<ticket>.<MAC>`, signed with a key derived from the API key secret; the part after `#` is sent to no server. The customer endpoint checks the MAC, that the ticket is open and that the agent has started the video, so a link cannot be changed into another ticket's.
5. **The supervisor.** **Who is in the call** lists `GET /v1/rooms/{room}/participants`, following `nextCursor`. **Remove** calls `DELETE /v1/rooms/{room}/participants/{identity}`: the person is disconnected (`kicked`) and can join again at once. **Remove and ban** adds `?ban=true`: that identity cannot join the room until its token expires.
6. **Resolve.** `DELETE /v1/rooms/{room}` disconnects everybody (`room_closed`); `404` means nobody was in the room. The ticket is marked resolved, and its link stops giving tokens.
7. **Calls left alone.** `StaleRoomCloser` runs once a minute (`@EnableScheduling`, `@Scheduled(fixedDelay)`). It lists the open rooms with `GET /v1/rooms`, skips any that are not this app's tickets, lists each ticket room's participants, and remembers when an `agent-` identity was last there. A room without an agent for `AGENT_ABSENT_LIMIT` (15 minutes) is closed and its ticket resolved.

## Before you go live

- **Sign-in.** `AGENT_PASSCODE` and `SUPERVISOR_PASSCODE` stand in for your helpdesk's sign-in (Spring Security with your identity provider), and the link for your customer's. Check in `TicketController` that the ticket belongs to the agent, and give each agent an identity of their own if several work on one ticket.
- **Tickets in a database.** `Tickets` keeps them in memory: a restart loses them, and the scheduled job no longer knows those rooms. Keep them with your tickets.
- **Several instances.** The scheduled job runs in each one. Closing a room twice is harmless (the second call answers `404`), but a lock such as ShedLock keeps the work and the logs to one instance.
- **The ban lasts as long as the token.** A banned identity can join again once its token expires (10 minutes here), and the link gives the same identity. If someone must stay out, also stop giving tokens for that ticket.
- **Room size.** Your plan limits the people in one room (Free 10, Pro 25, Business 100).
- **The secret.** Keep it in the platform's environment or a secrets manager, never in `application.properties`, the image or the page.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set AGENT_PASSCODE` in the log or on the page | Set the variables in the environment of the process and restart |
| `wrong passcode` | Type the value of `AGENT_PASSCODE` or `SUPERVISOR_PASSCODE` |
| `this link is not a ticket of this desk` | The link was changed, the server restarted (tickets are in memory), or the API key secret changed |
| `the agent has not started the video yet` | The agent clicks **Start video** first |
| `the ticket is closed` | The ticket was resolved, or closed by the scheduled job |
| `purpleUMe answered unauthorized` | The secret is incomplete or the key was revoked; the log has the request id |
| `forbidden: the identity is banned from this room` | A supervisor removed you with a ban; it ends when that token expires |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
./mvnw test
```

runs the tests of the whole app on a random port against a stand-in for the REST API (the `POST /v1/tokens` request with Bearer, room, ttl and the grants of each role, the customer's link, wrong passcodes, the supervisor's list over two pages, **Remove** with and without `?ban=true`, **Resolve**, API errors), and of the scheduled job with a clock the test moves: a room without an agent is closed after 15 minutes and only once, an agent coming back resets the wait, other applications' rooms are left alone. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs the same tests and, where Docker is available, builds the image and checks `/healthz`.

More: [REST API](https://purpleume.com/docs/api/), [concepts](https://purpleume.com/docs/concepts/), [browser SDK](https://purpleume.com/docs/web-sdk/).

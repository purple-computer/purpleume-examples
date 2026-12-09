# Team room with a Vercel AI SDK assistant

A video room for a team, with a chat beside the video that has an assistant in it. Write `@assistant` and a question: a route handler asks the model with the [Vercel AI SDK](https://ai-sdk.dev/), you read the answer as it is written, and everyone in the room gets the finished answer as a room message. Built with the Next.js App Router, [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) in the browser and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) in the route handlers.

**On the Pro plan, the free allowance and the beta credit cover about 340 one-hour meetings of four people a month during the beta** (720p, video not moderated), and the free allowance alone about 170 after it. The model is billed by its provider, not by purpleUMe. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=vercel-ai-sdk-chat&project-name=vercel-ai-sdk-chat&repository-name=vercel-ai-sdk-chat&env=PURPLEUME_API_SECRET,TEAM_PASSCODE,OPENAI_API_KEY,OPENAI_CHAT_MODEL&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20a%20team%20passcode%20of%20at%20least%2012%20characters%2C%20and%20the%20key%20and%20model%20name%20of%20your%20OpenAI-style%20model&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the limits on questions, and asks for four values: your API key secret, the passcode your team joins with, and the key and model name of the model. For a model that is not on OpenAI, add `OPENAI_BASE_URL` in the project's environment variables.

| File | What it does |
| --- | --- |
| [`lib/assistant.ts`](lib/assistant.ts) | `streamText` from the AI SDK, the answer streamed to the asker, then `rooms.sendMessage` with the finished answer for everyone |
| [`app/api/assistant/route.ts`](app/api/assistant/route.ts) | Checks the session and the limits, and returns the answer as a text stream |
| [`app/chat-room.tsx`](app/chat-room.tsx) | Client component: joins with `Room.connect(token, { getToken, messages: true })`, the video tiles, the chat panel, and the question sent to `/api/assistant` |
| [`app/api/token/route.ts`](app/api/token/route.ts) | A token for the team room with camera, microphone and the `message` grant |
| [`app/api/join/route.ts`](app/api/join/route.ts), [`lib/session.ts`](lib/session.ts) | Your name and the team passcode, in a signed cookie |
| [`lib/limits.ts`](lib/limits.ts) | Counters for the limits: memory on one server, Upstash Redis when its variables are set |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later, a purpleUMe account, and a model with the OpenAI-style API: an OpenAI key, a gateway, or a local server such as Ollama.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/vercel-ai-sdk-chat
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET` and choose a `TEAM_PASSCODE` of at least 12 characters. Set the model: `OPENAI_API_KEY` and `OPENAI_CHAT_MODEL` for OpenAI, or also `OPENAI_BASE_URL` for another server (for Ollama on your computer, `OPENAI_BASE_URL=http://localhost:11434/v1`, the key empty, and the name of a model you pulled). Then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, enter a name and the passcode, and join. Join again in a private window (or another browser) with another name: you see each other.
5. Write `@assistant what should we decide first?` in the chat. The other window shows the question and "The assistant is answering"; your window shows the answer as it is written; then both show the same answer.

Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `vercel-ai-sdk-chat/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`.

## How it works

1. **The token.** `/api/token` reads the session from the cookie and mints a token for the room `CHAT_ROOM` with camera, microphone and the `message` grant. The browser never picks the room or the identity.
2. **Chat.** Every line goes to the room with `room.sendMessage(text, { topic: 'chat' })`. Messages are not stored: whoever joins later sees the lines from then on.
3. **A question.** A line that starts with `@assistant` goes to the room like any other, so everyone sees the question, and the page also posts it to `/api/assistant` with an id it makes and the last 12 lines it saw as context.
4. **The answer.** The route checks the session and the limits, sends a typing notice to the room (topic `assistant.typing`) with `rooms.sendMessage`, and calls `streamText`. The asker's page reads the response as it is written. When the model is done, the route sends the finished answer to everyone with `rooms.sendMessage` (topic `assistant`), and only then ends the response, so the message is sent within the request.
5. **Only the server speaks for the assistant.** A message sent through the REST API arrives without `from`. Pages accept the topics `assistant` and `assistant.typing` only without `from`, so a participant cannot post as the assistant. The asker's page replaces the streamed text with the room's answer, which has the same id.
6. **When the model fails.** An error or a model that takes more than 25 seconds ends in a short apology sent to the room, so nobody waits for an answer that will not come. Answers are limited to 400 tokens, and cut to fit in a room message (4096 bytes).
7. **Limits.** Five questions a minute per person and 30 every ten minutes per room: every question is a model call you pay for.

The assistant reads the chat, not the call: it is a route handler outside the room. For an assistant that hears what is said and answers aloud, run it as a participant in Python or Go, as [python-voice-agent](../python-voice-agent/) does.

## Before you go live

- **Your sign-in.** The team passcode is shared by everyone. Put your own sign-in in `/api/join` (or in front of it) and keep the rule that the token and assistant routes only trust the session.
- **What goes to the model.** The question, the asker's name and the last 12 chat lines go to the model's provider. Tell your users, and choose a provider whose terms fit your data.
- **The context comes from the asker's page.** It is only text for the model, and the answer is marked as the assistant's. If you need the model to read a record that people cannot change, keep the chat lines in your database and read them there.
- **The limits.** Change `PER_PERSON` and `PER_ROOM` in [`app/api/assistant/route.ts`](app/api/assistant/route.ts) to what you are willing to pay for, and set a spending limit with your model provider.
- **Time on Vercel.** `maxDuration` is 30 seconds. Keep the answers short, or raise it within your plan's limit.
- **Room size.** 10 people per room on the Free plan, 25 on Pro, 100 on Business; the next person is refused with `limit_exceeded`.
- **Spending limit.** Set a spending limit in the purpleUMe dashboard.
- **The secrets.** Keep the API key secret and the model key in server code only. Never give them a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `wrong passcode` | Check `TEAM_PASSCODE`; it must be at least 12 characters, or nobody can join |
| `Set OPENAI_CHAT_MODEL (see .env.example).` | Set the model name, and the key and address of the model's server |
| The assistant answers "Sorry, I could not answer that just now." | The model call failed or took too long: the server's log says why (a wrong key, model name or `OPENAI_BASE_URL`) |
| `The assistant has had many questions; wait a little.` | The limits on questions; see "Before you go live" |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `limit_exceeded` (`room_participants`) when joining | The room reached your plan's size; wait for someone to leave, or move to a larger plan |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token and join routes (grants, no session, a forged cookie, the passcode and its limit) and of the assistant route against a stand-in for an OpenAI-style server and for the REST client: the answer streamed to the asker, the typing notice and the finished answer sent to the room, the chat lines given to the model, the fallback when the model fails, and the limits. No request goes to purpleUMe or to a model provider.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [join from the server](https://purpleume.com/docs/join-from-server/).

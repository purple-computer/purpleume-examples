# AI voice agent in Go

A caller joins a room from a web page and talks to an assistant that is a Go program. One binary serves the page, signs the tokens and starts an agent goroutine for each call; the agent joins the room with the `rtc` package of the Go SDK, hears the caller's microphone and answers with its own audio track. The `rtc` package hands over Opus packets and takes Opus packets, without decoding: the agent finds the end of each utterance from the size of the packets, sends what it heard to speech to text as an Ogg Opus file, and plays speech that comes back as Ogg Opus, all in pure Go without cgo. The recipe is `runAgent()` and the `agent` type in [`agent.go`](agent.go).

**Status:** This example has not yet been tested on Railway or Render. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**Each call is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 call-hours a month during the beta. In `llm` mode, the speech and language models are billed by whoever runs them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.go`](agent.go) | `runAgent()` joins the room with `rtc.Connect`, publishes an Opus track through an `rtc.Pacer` and reads the caller's packets; `turns` cuts them into utterances; `agent` answers each one in a goroutine that the next utterance cancels |
| [`ai.go`](ai.go) | Speech to text (an Ogg Opus upload), a chat completion and text to speech (`response_format: opus`) over the OpenAI-style API, for `AGENT_MODE=llm` |
| [`ogg.go`](ogg.go) | Wraps Opus packets in an Ogg Opus file, and takes the packets out of one |
| [`main.go`](main.go) | The settings, `POST /api/call` (passcode, a new room, the caller's token, an agent goroutine), `GET /healthz`, a limit of calls |
| [`index.html`](index.html) | The call page, embedded in the binary: joins with `@purpleume/rtc`, publishes the microphone, plays the agent, shows its state and the captions |
| [`agent_test.go`](agent_test.go) | Tests with made-up packets, a made-up room and a made-up AI server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

The agent has two modes:

| `AGENT_MODE` | What the agent does |
| --- | --- |
| `echo` (default) | Says back what it heard, half a second after you stop: the same Opus packets. Needs no other service |
| `llm` | Turns your speech into text, asks a language model for an answer and speaks it, with any server that offers the OpenAI-style API |

## Run it

You need Go 1.26 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/go-voice-agent
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET` and a `ROOM_PASSCODE` of at least 12 characters, then start it:

   ```sh
   go run .
   ```

4. Open http://localhost:8080, type the passcode and click **Call**. Say something and stop: the agent says it back. Use headphones, so that the agent does not hear itself.

### Talk to a language model

Set `AGENT_MODE=llm` in `.env` and fill in `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL`, `OPENAI_TTS_MODEL` and `OPENAI_TTS_VOICE`. The server's `/audio/transcriptions` has to read Ogg Opus and its `/audio/speech` has to write `opus` (Ogg Opus); OpenAI's API and most Whisper-based servers do. `AGENT_LANGUAGE` and `AGENT_PROMPT` are optional. The binary checks these when it starts and names any that are missing.

## How it works

1. **A call.** The page posts the passcode to `POST /api/call`. The server checks it, picks a new room (`call-...`) and an identity (`caller-...`), signs the caller's token with the API key secret (which never leaves the server) and starts `runAgent` in a goroutine. At most `MAX_CALLS` calls run at a time; more get 503. When the SDK has to reconnect, the page asks for a new token for the same room and identity, which the server gives only while that call is going on.
2. **Tokens.** Both tokens make the room voice-only (`MaxResolution: purpleume.ResolutionAudio`), whose participant minutes have a lower price. The grants are written out: the agent may publish a microphone track, subscribe and send messages; the caller may publish a microphone and subscribe, but not send messages, so every caption on the page comes from the agent.
3. **Joining.** `rtc.Connect` with `Subscribe: rtc.SubscribeAudio`, `Messages: true`, and `GetToken` for reconnections. The agent's voice is an `rtc.NewLocalTrack` with `CodecOpus`, published with `room.Publish` and fed through `rtc.NewPacer`, which sends at the speed the sound is played. On `TrackSubscribed` for the caller's microphone, a goroutine reads `track.ReadSample`: one Opus packet of 20 ms each time.
4. **Utterances without decoding.** Opus packets of speech are larger than those of silence or quiet noise. `turns` counts a packet of at least `AGENT_SPEECH_BYTES` (40) as speech: three in a row begin an utterance, 0.7 seconds of small packets end it, and a little from before the start is kept.
5. **The answer.** In `echo` mode the answer is the utterance's own packets. In `llm` mode `oggFile` wraps the packets in an Ogg Opus file for `/audio/transcriptions`; the text goes to `/chat/completions` with the conversation so far; `/audio/speech` with `response_format: opus` returns Ogg Opus, and `oggPackets` takes out the packets for the pacer. Each answer runs in its own goroutine with its own context.
6. **Barge-in.** When the caller starts talking while the agent speaks, the agent cancels the answer's context, which stops the HTTP requests and the pushing, and calls `pacer.Clear()` to drop what was not sent yet.
7. **What the page shows.** The agent sends `{"state": "listening"}` (or `thinking`, `speaking`) on the topic `agent.state` and the captions on the topic `transcript`, with the same forms as the Python SDK's `send_agent_state` and `send_transcript`. The page shows these only when they come from the agent's identity.
8. **The end of a call.** When the caller leaves (`ParticipantLeft`), the agent's context is cancelled and it leaves too, so the room ends. An agent whose caller never arrives leaves after 60 seconds. On `SIGTERM` the server stops taking calls and waits for every agent to leave its room.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `go-voice-agent`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `ROOM_PASSCODE` and, for `llm`, the `OPENAI_*` variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `go-voice-agent/render.yaml`. It asks for the same values.

The image is a static binary on distroless, without cgo. Each instance owns the calls it started; to carry more calls, run more instances behind your load balancer.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many calls one person may start.
- **The size check is minimal.** It works in a quiet room with headphones. For noisy rooms, decode the Opus packets with a decoder of your choice and use a voice activity detection model, or use a speech service that detects turns itself.
- **Faster answers.** The agent waits for the whole answer and the whole speech before it speaks. Streaming the chat completion and synthesising sentence by sentence starts the voice earlier.
- **Cap the calls per instance.** Each call is a handful of goroutines and an HTTP client; watch memory and CPU (the WebRTC stack encrypts every packet) and set `MAX_CALLS` to what one instance carries.
- **Tell people that an agent listens.** The agent is listed like any participant, with the name `Voice agent (Go)`; its minutes count like those of any participant. In `llm` mode, what people say goes to the server you configured.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `every agent is busy` | `MAX_CALLS` calls are going on; wait, or raise it |
| The agent never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_SPEECH_BYTES` |
| The agent answers noise | Use headphones, or raise `AGENT_SPEECH_BYTES` |
| `no answer: /audio/transcriptions: 400 ...` | The server does not read Ogg Opus: use one that does |
| `no answer: ogg: not Ogg Opus` | The server's `/audio/speech` does not write Ogg Opus for `response_format: opus` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
go test ./...
```

runs the tests with a made-up secret: the utterance detector on packets of speech and silence (an utterance, a click, quiet, a long one cut), Ogg Opus in both directions (with a packet longer than 255 bytes), `echo` mode with a made-up track, voice and room, one `llm` turn against a made-up AI server (the Ogg upload, the chat, the speech, the captions), barge-in, the grants of both tokens, the settings and the HTTP answers (busy, a new token for the same call, a missing setting). No request goes to purpleUMe or an AI server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [the rtc package](https://pkg.go.dev/github.com/purple-computer/purpleume-go-sdk/rtc), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).

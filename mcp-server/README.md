# MCP server for purpleUMe rooms and tokens

A [Model Context Protocol](https://modelcontextprotocol.io/) server you run yourself, so that Claude, Cursor or another MCP client can do the routine room work while you build: mint a short-lived token for a test room, see which rooms are open and who is in them, send a message into a room, and close it when you are done. It calls purpleUMe with the API key you put in its configuration. It runs on your computer over stdio, or as a small HTTP server on Vercel or Railway behind a passcode. The recipe is [`src/tools.js`](src/tools.js).

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**The tools cost nothing: listing, getting and closing rooms and sending messages are not billed.** People who join with a minted token are participants like any others; on the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 690 hours of two-person 720p calls a month during the beta. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=mcp-server&project-name=purpleume-mcp-server&repository-name=purpleume-mcp-server&env=PURPLEUME_API_SECRET,MCP_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20of%20a%20development%20project%20and%20a%20passcode%20of%20at%20least%2024%20characters%20for%20MCP%20clients&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: an API key secret and a passcode that MCP clients send as a Bearer token. The server answers at `https://<your-app>.vercel.app/mcp`.

| File | What it does |
| --- | --- |
| [`src/tools.js`](src/tools.js) | The six tools, registered on an `McpServer` with zod input schemas, descriptions and annotations; each calls the server SDK |
| [`src/stdio.js`](src/stdio.js) | The server over stdio, started by Claude Code, Claude Desktop or Cursor on your computer |
| [`src/http.js`](src/http.js) | The server over Streamable HTTP, stateless, behind `MCP_PASSCODE` |
| [`api/mcp.js`](api/mcp.js), [`vercel.json`](vercel.json) | The Vercel function at `/mcp` |
| [`server.mjs`](server.mjs) | For Railway and containers: `/mcp` and `GET /healthz` |
| [`test/`](test/) | Tests with a made-up API key, a fake REST client and real MCP clients |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

| Tool | What it does |
| --- | --- |
| `mint_token` | Signs a token for a room name and identity on this machine: 10 minutes by default (60 to 3600 seconds), `publish: false` for a viewer, `message` on or off. The room starts when someone joins with it |
| `list_rooms` | The open rooms and how many are in each (`rooms.listAll`) |
| `get_room` | One open room (`rooms.get`) |
| `list_participants` | Who is in a room and what each publishes (`participants.listAll`) |
| `send_message` | A message on a topic to everyone in a room or to up to 16 identities (`rooms.sendMessage`) |
| `close_room` | Disconnects everyone and ends the room (`rooms.close`); marked destructive, so the client asks you first |

## Run it

You need Node.js 20.6 or later and a purpleUMe account. Use a separate development project: an assistant can call tools in ways you did not plan, and a development key limits what a mistake can reach.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/mcp-server
   npm install
   ```

3. Add the server to your MCP client, with the full path to `src/stdio.js` and the secret in its environment. The secret goes into the client's configuration, never into the chat.

   **Claude Code:**

   ```sh
   claude mcp add purpleume -e PURPLEUME_API_SECRET=pum_sk_... -- node /path/to/mcp-server/src/stdio.js
   ```

   **Claude Desktop** (`claude_desktop_config.json`) and **Cursor** (`.cursor/mcp.json` in your project, or `~/.cursor/mcp.json`):

   ```json
   {
     "mcpServers": {
       "purpleume": {
         "command": "node",
         "args": ["/path/to/mcp-server/src/stdio.js"],
         "env": { "PURPLEUME_API_SECRET": "pum_sk_..." }
       }
     }
   }
   ```

4. Ask the assistant: "Make a token for a new test room for me, and one for a viewer." Join with the first token from your app (or the [quickstart](../quickstart/)) so that the room starts, then ask "Who is in the test room?", "Send a chat message saying hello into it", and "Close it".

### Run it as an HTTP server

For a server that several people or machines reach, deploy it to Vercel with the button above, or run `server.mjs`:

```sh
PURPLEUME_API_SECRET=pum_sk_... MCP_PASSCODE=<24 or more characters> npm start
```

It answers at `http://localhost:3000/mcp`. Add it to the client with the passcode as a header:

```sh
claude mcp add --transport http purpleume https://<your-app>.vercel.app/mcp --header "Authorization: Bearer <MCP_PASSCODE>"
```

In Cursor, use `"url": "https://<your-app>.vercel.app/mcp"` and `"headers": { "Authorization": "Bearer <MCP_PASSCODE>" }` instead of `command`.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret of a development project |
| `MCP_PASSCODE` | required for HTTP | At least 24 characters; MCP clients send it as `Authorization: Bearer ...` |
| `PORT` | `3000` | The port of `server.mjs` |

## How it works

1. **Tools.** `createServer()` registers each tool on an `McpServer` with `registerTool(name, { description, inputSchema, annotations }, handler)`. The input schemas are zod objects: a room name must match the room name pattern of purpleUMe, a ttl is 60 to 3600 seconds, a payload at most 4096 bytes. The MCP SDK checks the input before a handler runs and returns a tool error otherwise.
2. **What the assistant reads.** The descriptions say what each tool does and what it does not: `mint_token` says that a room needs no creating and that the token is a secret for that room; `close_room` says it cannot be undone and to ask first. The annotations tell the client the same: `readOnlyHint` on the tools that only read, `destructiveHint` on `close_room`.
3. **Tokens.** `mint_token` signs with `AccessToken.mint` on this machine, without a request. The grants are written out (a token without grants allows everything): subscribe, `message` as asked, and with `publish: false` no sources at all. The ttl is short because a token in a chat transcript stays there.
4. **REST.** The other tools call `PurpleumeClient`: `rooms.listAll`, `rooms.get`, `participants.listAll`, `rooms.sendMessage`, `rooms.close`. A purpleUMe error comes back as a tool error carrying its code (`not_found`, `rate_limited`, ...), so the assistant can explain it; `not_found` is reworded to say that the room is not open.
5. **stdio.** `src/stdio.js` connects the server to a `StdioServerTransport`. Standard output carries the protocol, so the server writes nothing else there; its one log line goes to standard error.
6. **HTTP.** `src/http.js` checks `MCP_PASSCODE` in constant time, then creates a new server and a `WebStandardStreamableHTTPServerTransport` for every request, without a session id and with JSON answers. It works the same in a Vercel function (`api/mcp.js`) and in `server.mjs`, which turns a Node request into a web `Request`.

## Before you go live

- **This is a development tool.** It acts on a project with an API key; keep it to development projects and the people who build with them.
- **The passcode is the key to your key.** Whoever has `MCP_PASSCODE` can mint tokens and close rooms in that project. Make it long and random, give each person their own deployment or rotate it when someone leaves, and do not put it in a repository.
- **Tokens in transcripts.** Tokens show up in the chat and in the client's logs. Keep the ttl short and the grants narrow; a viewer token with `publish: false` is enough to watch.
- **What it can reach.** The server only acts on the project through the REST API and tokens. It does not join calls, see video or hear audio.
- **Add tools with care.** Removing participants, banning and changing moderation settings exist in the server SDK; if you add tools for them, mark them `destructiveHint` and say in the description to ask first.

## If it does not work

| What you see | What to do |
| --- | --- |
| The client shows the server as failed, and its log says `Set PURPLEUME_API_SECRET` | Put the secret in the `env` of the server's configuration |
| `unauthorized` from a tool | The secret is incomplete or the key was revoked |
| `401` from `/mcp` | Send `Authorization: Bearer <MCP_PASSCODE>` |
| `503` from `/mcp` | `MCP_PASSCODE` is missing or shorter than 24 characters, or the API key secret is missing |
| `not_found: the room is not open` | Nobody is in that room: join it with a minted token first. Right after `close_room`, `get_room` can still show the room for about a second |
| The client does not ask before `close_room` | Some clients ignore annotations: allow tools one by one in the client's settings |
| `limit_exceeded` when joining | The room is full for the plan (10 on the Free plan) |

## Test

```sh
npm test
```

runs the tests with a made-up secret: the list of tools and their annotations, the claims and grants of a minted token, input refused by the schemas, the REST calls of the other tools against a fake client, a purpleUMe error as a tool error, the HTTP handler (no passcode, a wrong one, a short one, no secret, then `initialize` and `tools/list`), `src/stdio.js` started like a client starts it, and `server.mjs` answering `/healthz`. No request goes to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [messages](https://purpleume.com/docs/messages/), [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk).

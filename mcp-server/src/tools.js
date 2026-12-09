// The tools of the MCP server: what Claude, Cursor or another MCP client can
// do with your purpleUMe project. Each tool is a thin layer over the server
// SDK; the descriptions are what the assistant reads to decide when to call
// a tool, so they say what it does and what it does not.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AccessToken, ApiError, PurpleumeClient, PurpleumeError } from '@purpleume/server';
import { z } from 'zod';

export const NAME = 'purpleume';
export const VERSION = '0.1.0';

const room = z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/, 'A-Z a-z 0-9 _ . : - only, 1 to 128 characters')
  .describe('Room name. A room starts when the first participant joins with a token for it; there is nothing to create.');
const identity = z.string().regex(/^[A-Za-z0-9_.:@-]{1,128}$/).describe('Participant identity, unique in the room');

/** Reads PURPLEUME_API_SECRET from the environment: the MCP client's configuration, never the chat. */
export function fromEnv(env = process.env) {
  const apiSecret = env.PURPLEUME_API_SECRET ?? '';
  if (!apiSecret) throw new Error('Set PURPLEUME_API_SECRET in the env of the MCP server (see .env.example).');
  return { client: new PurpleumeClient({ apiSecret }), tokens: new AccessToken({ apiSecret }) };
}

const text = (value) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] });

/** A purpleUMe error as a tool error, with its code, so the assistant can explain it. */
function failed(err) {
  if (err instanceof ApiError && err.code === 'not_found') {
    return { isError: true, ...text('not_found: the room is not open (nobody is in it), or the participant is not there.') };
  }
  if (err instanceof PurpleumeError) return { isError: true, ...text(`${err.code}: ${err.message}`) };
  throw err;
}

const run = (fn) => async (args) => {
  try {
    return await fn(args);
  } catch (err) {
    return failed(err);
  }
};

/**
 * One MCP server with the purpleUMe tools. `client` is a PurpleumeClient and
 * `tokens` an AccessToken (tests pass fakes).
 */
export function createServer({ client, tokens }) {
  const server = new McpServer({ name: NAME, version: VERSION });

  // purpleume:excerpt start
  server.registerTool('mint_token', {
    title: 'Mint a connection token',
    description: 'Signs a short-lived token to join a room, for a second browser or a test client. ' +
      'Make up a fresh room name for a test; the room starts when someone joins with the token. ' +
      'The token is a secret for that room: show it only to the person who asked.',
    inputSchema: {
      room,
      identity,
      name: z.string().max(128).optional().describe('Display name'),
      ttlSeconds: z.number().int().min(60).max(3600).default(600).describe('Seconds until the token expires (60 to 3600)'),
      publish: z.boolean().default(true).describe('false for a viewer who only watches and listens'),
      message: z.boolean().default(true).describe('Whether the participant may send messages'),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, run(async ({ room, identity, name, ttlSeconds, publish, message }) => {
    const token = tokens.mint({
      room, identity, name, ttl: ttlSeconds,
      // Written out: a token without grants allows everything.
      grants: { publish, subscribe: true, sources: publish ? ['camera', 'microphone', 'screen'] : [], message },
    });
    const expires = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    return text({ room, identity, expires, token });
  }));

  server.registerTool('close_room', {
    title: 'Close a room',
    description: 'Disconnects everyone in the room at once and ends it. This cannot be undone: ask the user before calling it.',
    inputSchema: { room },
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: true },
  }, run(async ({ room }) => {
    await client.rooms.close(room); // DELETE /v1/rooms/{room}
    return text(`Closed ${room}.`);
  }));
  // purpleume:excerpt end

  server.registerTool('list_rooms', {
    title: 'List open rooms',
    description: 'The rooms that are open now (somebody is in them), with how many participants each has.',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, run(async () => {
    const rooms = [];
    for await (const r of client.rooms.listAll()) {
      rooms.push({ name: r.name, participants: r.participantCount, region: r.region, since: r.createdAt });
      if (rooms.length >= 200) break;
    }
    return text(rooms.length ? rooms : 'No room is open.');
  }));

  server.registerTool('get_room', {
    title: 'Get a room',
    description: 'One open room: when it started, its region, how many are in it and whether its video is moderated.',
    inputSchema: { room },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, run(async ({ room }) => text(await client.rooms.get(room))));

  server.registerTool('list_participants', {
    title: 'List participants',
    description: 'Who is in an open room now, and what each publishes (camera, microphone, screen; muted or not).',
    inputSchema: { room },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, run(async ({ room }) => {
    const people = [];
    for await (const p of client.participants.listAll(room)) {
      people.push({
        identity: p.identity, name: p.name, joinedAt: p.joinedAt,
        tracks: p.tracks.map((t) => `${t.source}${t.muted ? ' (muted)' : ''}`),
      });
    }
    return text(people.length ? people : `Nobody is in ${room}.`);
  }));

  server.registerTool('send_message', {
    title: 'Send a message into a room',
    description: 'Posts a message on a topic to everyone in an open room, or to up to 16 identities. ' +
      'Clients receive it on their message event, with no sender identity. Useful to test chat or reactions.',
    inputSchema: {
      room,
      payload: z.string().min(1).max(4096).describe('The message, usually JSON; at most 4096 bytes'),
      topic: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/).optional().describe('For example chat or reaction'),
      to: z.array(identity).min(1).max(16).optional().describe('Only these identities; omit for everyone'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, run(async ({ room, payload, topic, to }) => {
    if (new TextEncoder().encode(payload).length > 4096) return { isError: true, ...text('The payload is larger than 4096 bytes.') };
    await client.rooms.sendMessage(room, { payload, topic, to }); // POST /v1/rooms/{room}/messages
    return text(`Sent to ${to ? to.join(', ') : `everyone in ${room}`}${topic ? ` on ${topic}` : ''}.`);
  }));

  return server;
}

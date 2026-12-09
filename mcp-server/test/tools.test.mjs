import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AccessToken, ApiError, decodeToken } from '@purpleume/server';

import { createServer } from '../src/tools.js';
import { handleMcp, passcodeOK } from '../src/http.js';

// A made-up secret of the right shape: tokens are signed locally, and the
// REST calls go to a fake client, so nothing is sent to purpleUMe.
const SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const PASSCODE = 'a long passcode for the mcp server';

function fakeClient() {
  const calls = [];
  const room = { name: 'e2e-test', region: 'global', sid: 'RM_1', createdAt: '2026-12-09T10:00:00Z', participantCount: 1, moderated: false };
  return {
    calls,
    rooms: {
      async *listAll() { calls.push('rooms.list'); yield room; },
      async get(name) {
        calls.push(`rooms.get ${name}`);
        if (name !== 'e2e-test') throw new ApiError({ code: 'not_found', message: 'room not active', status: 404 });
        return room;
      },
      async close(name) { calls.push(`rooms.close ${name}`); },
      async sendMessage(name, req) { calls.push(`rooms.sendMessage ${name} ${JSON.stringify(req)}`); },
    },
    participants: {
      async *listAll(name) {
        calls.push(`participants.list ${name}`);
        yield { sid: 'PA_1', identity: 'guest-1', name: 'Ana', joinedAt: '2026-12-09T10:00:01Z', tracks: [{ sid: 'TR_1', kind: 'audio', source: 'microphone', muted: true }] };
      },
    },
  };
}

async function connect(client = fakeClient()) {
  const server = createServer({ client, tokens: new AccessToken({ apiSecret: SECRET }) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const mcp = new Client({ name: 'test', version: '1.0.0' });
  await mcp.connect(b);
  return { mcp, client };
}

const textOf = (result) => result.content[0].text;

test('the tools the assistant sees, with close_room marked destructive', async () => {
  const { mcp } = await connect();
  const { tools } = await mcp.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['close_room', 'get_room', 'list_participants', 'list_rooms', 'mint_token', 'send_message']);
  const close = tools.find((t) => t.name === 'close_room');
  assert.equal(close.annotations.destructiveHint, true);
  assert.match(close.description, /ask the user/);
  assert.equal(tools.find((t) => t.name === 'list_rooms').annotations.readOnlyHint, true);
});

test('mint_token signs locally with written-out grants and a short ttl', async () => {
  const { mcp, client } = await connect();
  const result = await mcp.callTool({ name: 'mint_token', arguments: { room: 'e2e-test', identity: 'viewer-1', publish: false } });
  const body = JSON.parse(textOf(result));
  const { claims } = decodeToken(body.token);
  assert.equal(claims.room, 'e2e-test');
  assert.equal(claims.sub, 'viewer-1');
  assert.equal(claims.exp - claims.iat, 600);
  assert.deepEqual(claims.grants, { publish: false, subscribe: true, sources: [], message: true });
  assert.equal(client.calls.length, 0, 'no request: the room starts when someone joins');
});

test('bad input is refused before anything runs', async () => {
  const { mcp } = await connect();
  const bad = await mcp.callTool({ name: 'mint_token', arguments: { room: 'no spaces', identity: 'x', ttlSeconds: 999999 } });
  assert.equal(bad.isError, true);
});

test('rooms, participants and messages go to the REST API', async () => {
  const { mcp, client } = await connect();
  assert.equal(JSON.parse(textOf(await mcp.callTool({ name: 'list_rooms', arguments: {} })))[0].name, 'e2e-test');
  const people = JSON.parse(textOf(await mcp.callTool({ name: 'list_participants', arguments: { room: 'e2e-test' } })));
  assert.deepEqual(people[0].tracks, ['microphone (muted)']);
  await mcp.callTool({ name: 'send_message', arguments: { room: 'e2e-test', payload: '{"text":"hi"}', topic: 'chat', to: ['guest-1'] } });
  await mcp.callTool({ name: 'close_room', arguments: { room: 'e2e-test' } });
  assert.deepEqual(client.calls, [
    'rooms.list',
    'participants.list e2e-test',
    'rooms.sendMessage e2e-test {"payload":"{\\"text\\":\\"hi\\"}","topic":"chat","to":["guest-1"]}',
    'rooms.close e2e-test',
  ]);
});

test('a purpleUMe error comes back as a tool error with its code', async () => {
  const { mcp } = await connect();
  const result = await mcp.callTool({ name: 'get_room', arguments: { room: 'nobody-here' } });
  assert.equal(result.isError, true);
  assert.match(textOf(result), /^not_found/);
});

test('HTTP: the passcode is required, then MCP works', async () => {
  const env = { MCP_PASSCODE: PASSCODE, PURPLEUME_API_SECRET: SECRET };
  const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } };
  const request = (auth, body = init) => new Request('http://localhost/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(auth ? { authorization: auth } : {}) },
    body: JSON.stringify(body),
  });
  assert.equal((await handleMcp(request(), { env })).status, 401);
  assert.equal((await handleMcp(request('Bearer wrong'), { env })).status, 401);
  assert.equal((await handleMcp(request(`Bearer ${PASSCODE}`), { env: { ...env, MCP_PASSCODE: 'short' } })).status, 503);
  assert.equal((await handleMcp(request(`Bearer ${PASSCODE}`), { env: { MCP_PASSCODE: PASSCODE } })).status, 503, 'no API key secret');

  const res = await handleMcp(request(`Bearer ${PASSCODE}`), { env });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).result.serverInfo.name, 'purpleume');

  const list = await handleMcp(request(`Bearer ${PASSCODE}`, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }), { env, sdk: { client: fakeClient(), tokens: new AccessToken({ apiSecret: SECRET }) } });
  assert.equal((await list.json()).result.tools.length, 6);
});

test('passcodeOK', () => {
  assert.equal(passcodeOK(`Bearer ${PASSCODE}`, PASSCODE), true);
  assert.equal(passcodeOK(PASSCODE, PASSCODE), false);
  assert.equal(passcodeOK('Bearer short', 'short'), false);
  assert.equal(passcodeOK(undefined, PASSCODE), false);
});

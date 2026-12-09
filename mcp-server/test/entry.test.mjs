import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const here = (p) => fileURLToPath(new URL(p, import.meta.url));

test('src/stdio.js speaks MCP on stdio, as Claude or Cursor start it', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [here('../src/stdio.js')],
    env: { PURPLEUME_API_SECRET: SECRET },
    stderr: 'pipe',
  });
  const mcp = new Client({ name: 'test', version: '1.0.0' });
  await mcp.connect(transport);
  const { tools } = await mcp.listTools();
  assert.equal(tools.length, 6);
  await mcp.close();
});

test('server.mjs answers /healthz and refuses /mcp without the passcode', async () => {
  const port = 41000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, [here('../server.mjs')], {
    env: { ...process.env, PORT: String(port), MCP_PASSCODE: 'a long passcode for the mcp server', PURPLEUME_API_SECRET: SECRET },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    await new Promise((resolve) => child.stdout.once('data', resolve));
    assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`)).status, 200);
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 401);
  } finally {
    child.kill();
  }
});

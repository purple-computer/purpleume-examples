// The MCP server over Streamable HTTP, for a deployed server (Vercel,
// Railway). Stateless: every request gets a new server and transport, so it
// runs on serverless functions and behind a load balancer.
//
// Anyone who can reach this URL could use your API key, so every request
// needs MCP_PASSCODE as a Bearer token (MCP clients send it as a header).
import { createHash, timingSafeEqual } from 'node:crypto';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createServer, fromEnv } from './tools.js';

const json = (status, body) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** Compares in constant time; hashing first makes both sides the same length. */
export function passcodeOK(header, expected) {
  if (!expected || expected.length < 24 || !header?.startsWith('Bearer ')) return false;
  const a = createHash('sha256').update(header.slice(7)).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Handles one request to /mcp. `sdk` is for tests; it defaults to the environment. */
export async function handleMcp(request, { env = process.env, sdk } = {}) {
  if (!env.MCP_PASSCODE || env.MCP_PASSCODE.length < 24) {
    return json(503, { error: 'Set MCP_PASSCODE to 24 or more characters' });
  }
  if (!passcodeOK(request.headers.get('authorization'), env.MCP_PASSCODE)) {
    return json(401, { error: 'Send MCP_PASSCODE as a Bearer token' });
  }
  try {
    sdk ??= fromEnv(env);
  } catch (err) {
    return json(503, { error: err.message });
  }
  const server = createServer(sdk);
  // No session id: each request stands alone. JSON answers instead of a
  // stream, since every tool answers at once.
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}

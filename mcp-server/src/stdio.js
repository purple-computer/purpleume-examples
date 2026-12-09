#!/usr/bin/env node
// The MCP server over stdio: Claude Desktop, Claude Code, Cursor and other
// MCP clients start this file and talk to it on standard input and output.
// Standard output carries the protocol, so nothing else is written there;
// messages for people go to standard error.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, fromEnv } from './tools.js';

let sdk;
try {
  sdk = fromEnv();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
await createServer(sdk).connect(new StdioServerTransport());
console.error('purpleUMe MCP server ready on stdio');

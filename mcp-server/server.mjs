// The MCP server over HTTP for Railway, a container or your own machine:
// POST /mcp (Streamable HTTP, MCP_PASSCODE as Bearer token) and GET /healthz.
// For Claude or Cursor on your own computer, src/stdio.js needs no server.
import { createServer } from 'node:http';
import { handleMcp } from './src/http.js';

const port = Number(process.env.PORT) || 3000;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok\n');
    return;
  }
  if (url.pathname !== '/mcp') {
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not found"}');
    return;
  }
  // Turn the Node request into a web Request for the shared handler.
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
    if (chunks.reduce((n, c) => n + c.length, 0) > 1 << 20) {
      res.writeHead(413).end();
      return;
    }
  }
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
  const response = await handleMcp(new Request(url, { method: req.method, headers: req.headers, body }));
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
});

server.listen(port, () => console.log(`MCP server on http://localhost:${port}/mcp`));

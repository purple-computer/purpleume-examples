// Lets an image build install Debian and Ubuntu packages on a host that may
// only open port 443: apt asks this proxy over HTTP, the proxy asks the mirror
// over HTTPS. Runs only while build.sh runs. apt checks the signatures itself.
import { createServer } from 'node:http';
import { Readable } from 'node:stream';

const MIRRORS = new Set(['deb.debian.org', 'security.debian.org', 'snapshot.debian.org', 'archive.ubuntu.com', 'security.ubuntu.com']);

createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return res.writeHead(400).end();
  }
  if (req.method !== 'GET' || url.protocol !== 'http:' || !MIRRORS.has(url.hostname)) return res.writeHead(403).end();
  url.protocol = 'https:';
  try {
    const headers = {};
    for (const h of ['range', 'if-modified-since', 'if-range']) if (req.headers[h]) headers[h] = req.headers[h];
    const r = await fetch(url, { headers });
    const out = {};
    for (const h of ['content-type', 'content-length', 'content-range', 'last-modified', 'etag']) if (r.headers.get(h)) out[h] = r.headers.get(h);
    res.writeHead(r.status, out);
    if (r.body) Readable.fromWeb(r.body).on('error', () => res.destroy()).pipe(res);
    else res.end();
  } catch {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  }
}).listen(12112, process.env.APT_PROXY_LISTEN || '10.201.1.1');

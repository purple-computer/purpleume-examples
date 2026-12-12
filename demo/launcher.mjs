// Starts and stops one container per visitor. The only part of the demo host
// that may talk to Docker. It listens on a unix socket and accepts three
// commands with a checked app name and session id, nothing else.
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, rmSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SID } from './lib.mjs';
import { apps, containerOf, portOf } from './run.mjs';

const SOCKET = process.env.LAUNCHER_SOCKET || '/run/demo/launcher.sock';
const MAX = Number(process.env.DEMO_MAX_INSTANCES || 40);
const LIFE_MS = Number(process.env.DEMO_SESSION_SECONDS || 420) * 1000;
const MAX_AI = Number(process.env.DEMO_MAX_AI || 4);
const live = new Map(); // "<app>--<sid>" -> { app, sid, ip, endsAt }

const docker = (...args) =>
  new Promise((ok, fail) => {
    execFile('docker', args, { timeout: 60000, maxBuffer: 1 << 20 }, (e, out, err) =>
      e ? fail(new Error(String(err || e).slice(0, 300))) : ok(out.trim()),
    );
  });

const name = (key) => 'demo-app-' + key;

async function start(app, sid) {
  const key = `${app}--${sid}`;
  const have = live.get(key);
  if (have) return have.ready;
  const a = Object.hasOwn(apps, app) ? apps[app] : null;
  if (!a || a.off) throw Object.assign(new Error('unknown app'), { status: 404 });
  if (live.size >= MAX) throw Object.assign(new Error('busy'), { status: 503 });
  if (a.ai && [...live.values()].filter((v) => apps[v.app].ai).length >= MAX_AI) throw Object.assign(new Error('busy'), { status: 503 });
  const item = { app, sid, ip: '', endsAt: Date.now() + (a.seconds ? a.seconds * 1000 : LIFE_MS) };
  live.set(key, item);
  item.ready = (async () => {
    const { env, args, port } = containerOf(app, a, sid);
    const dir = mkdtempSync(join(tmpdir(), 'demo-'));
    const file = join(dir, 'env');
    writeFileSync(file, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
    try {
      await docker('run', '-d', '--name', name(key), '--label', 'demo=app', '--log-driver', 'none', '--env-file', file, ...args);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    item.ip = await docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', name(key));
    for (let i = 0; i < 150; i++) {
      try {
        await fetch(`http://${item.ip}:${port}${a.health || '/'}`, { redirect: 'manual', signal: AbortSignal.timeout(2000) });
        return { ip: item.ip, port, endsAt: item.endsAt };
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    throw new Error('did not answer');
  })();
  item.ready.catch(() => stop(key));
  return item.ready;
}

async function stop(key) {
  live.delete(key);
  await docker('rm', '-f', name(key)).catch(() => {});
}

setInterval(() => {
  for (const [key, v] of live) if (Date.now() > v.endsAt) stop(key);
}, 2000);

const body = async (req) => {
  let s = '';
  for await (const c of req) if ((s += c).length > 2000) throw new Error('too long');
  return JSON.parse(s || '{}');
};

const server = createServer(async (req, res) => {
  const send = (status, v) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
  try {
    if (req.method === 'GET' && req.url === '/list') {
      return send(200, [...live.values()].filter((v) => v.ip).map(({ app, sid, ip, endsAt }) => ({ app, sid, ip, port: portOf(apps[app]), endsAt })));
    }
    const { app, sid } = await body(req);
    if (!/^[a-z0-9-]{1,60}$/.test(app || '') || !SID.test(sid || '')) return send(400, { error: 'bad request' });
    if (req.method === 'POST' && req.url === '/start') return send(200, await start(app, sid));
    if (req.method === 'POST' && req.url === '/stop') return await stop(`${app}--${sid}`), send(200, {});
    send(404, {});
  } catch (e) {
    console.error(String(e));
    send(e.status || 500, { error: e.message });
  }
});

const old = await docker('ps', '-aq', '--filter', 'label=demo=app').catch(() => '');
if (old) await docker('rm', '-f', ...old.split('\n'));
if (existsSync(SOCKET)) rmSync(SOCKET);
server.listen(SOCKET, () => chmodSync(SOCKET, 0o660));

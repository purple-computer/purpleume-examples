// Starts and stops one container per visitor. The only part of the demo host
// that may talk to Docker. It listens on a unix socket and accepts a few
// commands with a checked app name and session id, nothing else.
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, rmSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SID } from './lib.mjs';
import { Pool, call } from './pool.mjs';
import { apps, containerOf, portOf } from './run.mjs';

const SOCKET = process.env.LAUNCHER_SOCKET || '/run/demo/launcher.sock';
const MAX = Number(process.env.DEMO_MAX_INSTANCES || 40);
const LIFE_MS = Number(process.env.DEMO_SESSION_SECONDS || 300) * 1000;
const MAX_AI = Number(process.env.DEMO_MAX_AI || 4);
const live = new Map(); // "<app>--<sid>" -> { app, sid, ip, endsAt, slot }
const pool = new Pool();

const docker = (...args) =>
  new Promise((ok, fail) => {
    execFile('docker', args, { timeout: 60000, maxBuffer: 1 << 20 }, (e, out, err) =>
      e ? fail(new Error(String(err || e).slice(0, 300))) : ok(out.trim()),
    );
  });

const name = (key) => 'demo-app-' + key;

const lifeOf = (a) => (a.seconds ? a.seconds * 1000 : a.ai ? Math.min(240000, LIFE_MS) : LIFE_MS);

async function start(app, sid) {
  const key = `${app}--${sid}`;
  const have = live.get(key);
  if (have) return have.ready;
  const a = Object.hasOwn(apps, app) ? apps[app] : null;
  if (!a || a.off) throw Object.assign(new Error('unknown app'), { status: 404 });
  if (live.size >= MAX) throw Object.assign(new Error('busy'), { status: 503 });
  if (a.ai && [...live.values()].filter((v) => apps[v.app].ai).length >= MAX_AI) throw Object.assign(new Error('busy'), { status: 503 });
  const slot = a.pool ? pool.take() : null;
  if (a.pool && !slot) throw Object.assign(new Error('busy'), { status: 503 });
  const item = { app, sid, slot, ip: '', endsAt: Date.now() + lifeOf(a), called: false };
  live.set(key, item);
  item.ready = (async () => {
    const { env, args, port } = containerOf(app, a, sid, slot ? { PURPLEUME_API_SECRET: slot.api_secret, PURPLEUME_WEBHOOK_SECRET: slot.webhook_secret } : {});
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
        return { ip: item.ip, port, endsAt: item.endsAt, project: slot?.project };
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
  const item = live.get(key);
  live.delete(key);
  await docker('rm', '-f', name(key)).catch(() => {});
  if (item?.slot) pool.release(item.slot);
}

/**
 * The call of a session is connected. A session gets its minutes at the start,
 * to find the buttons in, and once more from here, for the call.
 */
function callStarted(key) {
  const item = live.get(key);
  if (!item?.ip) throw Object.assign(new Error('no session'), { status: 404 });
  if (!item.called) Object.assign(item, { called: true, endsAt: Date.now() + lifeOf(apps[item.app]) });
  return { endsAt: item.endsAt };
}

/** A token for guest.html: who is in the sample's room besides the visitor. */
async function guest(key) {
  const item = live.get(key);
  const g = apps[item?.app]?.guest;
  if (!g || !item.ip) throw Object.assign(new Error('no guest'), { status: 404 });
  const { token } = await call(item.slot, 'POST', '/v1/tokens', { room: g.room, identity: g.identity || 'guest-bob', name: g.name || 'Bob', ttl: 600 });
  return token;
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
      return send(200, [...live.values()].filter((v) => v.ip).map(({ app, sid, ip, endsAt, called, slot }) => ({ app, sid, ip, port: portOf(apps[app]), endsAt, called, project: slot?.project })));
    }
    const { app, sid } = await body(req);
    if (!/^[a-z0-9-]{1,60}$/.test(app || '') || !SID.test(sid || '')) return send(400, { error: 'bad request' });
    if (req.method === 'POST' && req.url === '/start') return send(200, await start(app, sid));
    if (req.method === 'POST' && req.url === '/stop') return await stop(`${app}--${sid}`), send(200, {});
    if (req.method === 'POST' && req.url === '/live') return send(200, callStarted(`${app}--${sid}`));
    if (req.method === 'POST' && req.url === '/guest') return send(200, { token: await guest(`${app}--${sid}`) });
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

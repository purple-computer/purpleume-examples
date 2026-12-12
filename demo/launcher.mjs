// Starts and stops one container per visitor. The only part of the demo host
// that may talk to Docker. It listens on a unix socket and accepts three
// commands with a checked app name and session id, nothing else.
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SID, fillEnv } from './lib.mjs';

const SOCKET = process.env.LAUNCHER_SOCKET || '/run/demo/launcher.sock';
const DOMAIN = process.env.DEMO_DOMAIN || 'purpleume.com';
const MAX = Number(process.env.DEMO_MAX_INSTANCES || 40);
const LIFE_MS = Number(process.env.DEMO_SESSION_SECONDS || 420) * 1000;
const MAX_AI = Number(process.env.DEMO_MAX_AI || 4);
const apps = JSON.parse(readFileSync(new URL('./apps.json', import.meta.url), 'utf8'));
const live = new Map(); // "<app>--<sid>" -> { app, sid, ip, endsAt }

const docker = (...args) =>
  new Promise((ok, fail) => {
    execFile('docker', args, { timeout: 60000, maxBuffer: 1 << 20 }, (e, out, err) =>
      e ? fail(new Error(String(err || e).slice(0, 300))) : ok(out.trim()),
    );
  });

const portOf = (a) => a.port || (a.kind === 'next' ? 443 : 8080);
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
    const host = `${app}-demo.${DOMAIN}`;
    const env = fillEnv(a.env, { sid, origin: `https://${host}` });
    // Next.js takes its own address from HOSTNAME and PORT, and puts it in the
    // links it makes. The name points to every address inside the container.
    if (a.kind === 'next') Object.assign(env, { HOSTNAME: host, PORT: '443' });
    if (a.ai) {
      const key = process.env.DEMO_AI_KEY;
      const url = process.env.DEMO_AI_URL;
      Object.assign(env, {
        OPENAI_BASE_URL: url, OPENAI_API_KEY: key, OPENAI_CHAT_MODEL: 'qwen4-35b-a3b', OPENAI_STT_MODEL: 'whisper-large-v3-turbo',
        OPENAI_TTS_MODEL: 'kokoro', OPENAI_TTS_VOICE: 'af_heart', SPEECH_BASE_URL: url, SPEECH_API_KEY: key, ...fillEnv(a.env, { sid, origin: `https://${host}` }),
      });
    }
    if (a.stripe) Object.assign(env, { STRIPE_SECRET_KEY: 'sk_test_demo', STRIPE_API_BASE: `http://${process.env.STRIPE_LISTEN}:12111` });
    for (const s of ['PURPLEUME_API_SECRET', ...(a.secrets || [])]) {
      if (!process.env[s]) throw new Error('missing secret ' + s);
      env[s] = process.env[s];
    }
    const dir = mkdtempSync(join(tmpdir(), 'demo-'));
    const file = join(dir, 'env');
    writeFileSync(file, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
    const tmpfs = ['/tmp', ...(a.tmpfs || [])].flatMap((p) => ['--tmpfs', `${p}:rw,nosuid,nodev,size=64m,mode=1777`]);
    const extra = a.kind === 'next' ? ['--add-host', `${host}:0.0.0.0`, '--tmpfs', '/app/.next/cache:rw,nosuid,nodev,size=64m,mode=1777'] : [];
    // demo-ai also reaches the media servers and the models.
    const network = a.ai || a.joins ? 'demo-ai' : 'demo-app';
    try {
      await docker(
        'run', '-d', '--name', name(key), '--label', 'demo=app', '--network', network,
        '--read-only', ...tmpfs, ...extra, '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
        '--memory', a.memory || '256m', '--memory-swap', a.memory || '256m', '--cpus', a.cpus || '1', '--pids-limit', '200',
        '--log-driver', 'none', '--restart', 'no', '--env-file', file,
        // Nothing to look up: the only names a sample needs are added here.
        ...(network === 'demo-ai' ? [] : ['--dns', '127.0.0.1']),
        '--add-host', 'api.purpleume.com:' + (process.env.DEMO_API_IP || '85.155.169.2'),
        'demo/' + app + ':current',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    item.ip = await docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', name(key));
    const port = portOf(a);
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

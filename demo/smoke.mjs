// Starts every sample once, the way the launcher does, and asks for its first
// page: node demo/smoke.mjs [name ...]. Writes one line of JSON per sample.
// Needs the settings of the launcher in the environment.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apps, containerOf } from './run.mjs';

const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(apps);
const sid = 'smoketest000';

async function one(app) {
  const a = apps[app];
  if (a.off) return { app, ok: false, off: a.off };
  if (spawnSync('docker', ['image', 'inspect', `demo/${app}:current`]).status) return { app, ok: false, why: 'no image' };
  const { env, args, port } = containerOf(app, a, sid);
  const dir = mkdtempSync(join(tmpdir(), 'smoke-'));
  const box = 'demo-smoke-' + app;
  const t = Date.now();
  try {
    writeFileSync(join(dir, 'env'), Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
    docker('run', '-d', '--name', box, '--label', 'demo=smoke', '--log-opt', 'max-size=1m', '--env-file', join(dir, 'env'), ...args);
    const ip = docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', box);
    for (let i = 0; i < 100; i++) {
      let r;
      try {
        r = await get(ip, port, a.a || '/', env.HOSTNAME || `${app}-demo.purpleume.com`);
      } catch {
        if (docker('inspect', '-f', '{{.State.Running}}', box) !== 'true') break;
        await new Promise((ok) => setTimeout(ok, 200));
        continue;
      }
      const html = r.body;
      const ms = Date.now() - t;
      await new Promise((ok) => setTimeout(ok, 500));
      const mem = docker('stats', '--no-stream', '--format', '{{.MemUsage}}', box).split(' ')[0];
      const type = r.headers['content-type'] || '';
      const page = r.status < 400 && (r.status >= 300 || /<(html|!doctype|div|body)/i.test(html));
      // Some samples are an API only: they run, and have nothing to show.
      return { app, ok: r.status < 500, page, status: r.status, type: type.split(';')[0], ms, mem, ...(page ? {} : { why: html.replace(/\s+/g, ' ').slice(0, 160), log: log(box) }) };
    }
    return { app, ok: false, why: 'did not answer', log: log(box) };
  } catch (e) {
    return { app, ok: false, why: String(e.stderr || e).slice(0, 300) };
  } finally {
    spawnSync('docker', ['rm', '-f', box]);
    rmSync(dir, { recursive: true, force: true });
  }
}
// Not fetch: it does not let the caller set Host.
const get = (host, port, path, name) =>
  new Promise((ok, fail) => {
    const q = request({ host, port, path, timeout: 5000, headers: { host: name, 'x-forwarded-proto': 'https', 'x-forwarded-for': '192.0.2.1' } }, async (r) => {
      let body = '';
      try {
        for await (const c of r) body += c;
      } catch (e) {
        return fail(e);
      }
      ok({ status: r.statusCode, headers: r.headers, body });
    });
    q.on('timeout', () => q.destroy(new Error('timeout'))).on('error', fail).end();
  });
function log(box) {
  const r = spawnSync('docker', ['logs', '--tail', '12', box], { encoding: 'utf8' });
  let s = r.stdout + r.stderr;
  for (const k of ['PURPLEUME_API_SECRET', 'PURPLEUME_WEBHOOK_SECRET', 'DEMO_AI_KEY']) if (process.env[k]) s = s.replaceAll(process.env[k], '***');
  return s.replace(/\s+/g, ' ').slice(-500);
}
for (const n of names) console.log(JSON.stringify(await one(n)));

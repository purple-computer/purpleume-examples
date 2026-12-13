// How one container of a sample runs: its settings and its limits. Used by the
// launcher for visitors and by smoke.mjs to try every sample once.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fillEnv } from './lib.mjs';

const read = (f) => {
  const u = new URL(f, import.meta.url);
  return existsSync(u) ? JSON.parse(readFileSync(u, 'utf8')) : {};
};
const DOMAIN = process.env.DEMO_DOMAIN || 'purpleume.com';
const SHARED = 8;

// apps.json is written by hand and wins; apps-more.json comes from scan.mjs.
export const apps = { ...read('./apps-more.json'), ...read('./apps.json') };
// The demos that borrow a project stay closed until those projects are ready for visitors.
if (process.env.DEMO_POOL_PUBLIC !== 'on') for (const a of Object.values(apps)) if (a.pool) a.public = false;
export const portOf = (a) => a.port || (a.kind === 'next' ? 443 : 8080);

/** Samples without a name of their own share a few (the DNS of the domain has a limit). */
export const hostOf = (app) => {
  if (!apps[app]?.shared) return app;
  let h = 0;
  for (const c of app) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `play${(h % SHARED) + 1}`;
};
export const isShared = (name) => new RegExp(`^play[1-${SHARED}]$`).test(name);

/** @returns {{ env: Record<string, string>, args: string[], port: number }} */
export function containerOf(app, a, sid, project = {}) {
  const host = `${hostOf(app)}-demo.${DOMAIN}`;
  const random = randomBytes(32);
  const vars = { sid, host, hostb: `${hostOf(app)}-demo-b.${DOMAIN}`, origin: `https://${host}`, secret: random.toString('hex'), secret64: random.toString('base64') };
  const env = {};
  // Next.js takes its own address from HOSTNAME and PORT, and puts it in the
  // links it makes. The name points to every address inside the container.
  if (a.kind === 'next') Object.assign(env, { HOSTNAME: host, PORT: '443' });
  if (a.ai) {
    const key = process.env.DEMO_AI_KEY;
    const url = process.env.DEMO_AI_URL;
    Object.assign(env, {
      OPENAI_BASE_URL: url, OPENAI_API_KEY: key, OPENAI_CHAT_MODEL: 'qwen4-35b-a3b', OPENAI_STT_MODEL: 'whisper-large-v3-turbo',
      OPENAI_TTS_MODEL: 'kokoro', OPENAI_TTS_VOICE: 'af_heart', SPEECH_BASE_URL: url, SPEECH_API_KEY: key,
    });
  }
  if (a.stripe) Object.assign(env, { STRIPE_SECRET_KEY: 'sk_test_demo', STRIPE_API_BASE: `http://${process.env.STRIPE_LISTEN}:12111` });
  Object.assign(env, fillEnv(a.env, vars));
  for (const s of ['PURPLEUME_API_SECRET', ...(a.secrets || [])]) {
    const v = project[s] || process.env[s];
    if (!v) throw new Error('missing secret ' + s);
    env[s] = v;
  }
  const tmpfs = ['/tmp', ...(a.tmpfs || [])].flatMap((p) => {
    const [path, exec] = p.split(':'); // "/path:exec" for a sample that unpacks a native library
    return ['--tmpfs', `${path}:rw,nosuid,nodev,${exec ? 'exec,' : ''}size=64m,mode=1777`];
  });
  const extra = a.kind === 'next' ? ['--add-host', `${host}:0.0.0.0`, '--tmpfs', '/app/.next/cache:rw,nosuid,nodev,size=64m,mode=1777'] : [];
  // demo-ai also reaches the media servers and the models.
  const network = a.ai || a.joins ? 'demo-ai' : 'demo-app';
  const memory = a.memory || '256m';
  const args = [
    '--network', network, '--read-only', ...tmpfs, ...extra, '--cap-drop', 'ALL', ...(a.caps || []).flatMap((c) => ['--cap-add', c]), '--security-opt', 'no-new-privileges',
    '--memory', memory, '--memory-swap', memory, '--cpus', a.cpus || '1', '--pids-limit', '200', '--restart', 'no',
    // Nothing to look up: the only names a sample needs are added here.
    ...(network === 'demo-ai' ? [] : ['--dns', '127.0.0.1']),
    '--add-host', 'api.purpleume.com:' + (process.env.DEMO_API_IP || '85.155.169.2'),
    'demo/' + app + ':current',
  ];
  return { env, args, port: portOf(a) };
}

// Writes apps-more.json: how to run every sample that is not in apps.json.
// What a sample needs is read from its Dockerfile and its .env.example.
// A sample that cannot run on the demo host gets a reason instead ("off").
//   node demo/scan.mjs          write the file
//   node demo/scan.mjs --check  fail when the file is out of date
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';


process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const byHand = JSON.parse(readFileSync('demo/apps.json', 'utf8'));
const fixes = JSON.parse(readFileSync('demo/fixes.json', 'utf8'));
const OUT = 'demo/apps-more.json';

const PHONE = /-(flutter|react-native|expo|swiftui|jetpack-compose|electron)$|^(flutter|react-native|expo|swiftui|uikit|jetpack-compose|android-views|electron|tauri|ionic-capacitor)$|android|ios-/;
const ACCOUNT = /^(ANTHROPIC|DEEPGRAM|ELEVENLABS|GEMINI|ASSEMBLYAI|CARTESIA|R2|S3|AWS|AUTH_GITHUB|FIREBASE)_/;
const OWN = { OPENAI: 'ai', SPEECH: 'ai', STRIPE: 'stripe' };

const text = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
function* files(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (/^(node_modules|\.next|public|test|tests|vendor|dist)$/.test(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* files(p);
    else if (/\.(m?[jt]sx?|py|php|rb|go|cs|java|kt|ex|exs|rs|vue|svelte)$/.test(e.name)) yield p;
  }
}

function look(dir) {
  if (PHONE.test(dir)) return { off: 'An app for a phone or a desktop' };
  const pkg = JSON.parse(text(`${dir}/package.json`) || '{}');
  const next = pkg.dependencies?.next && existsSync(`${dir}/package-lock.json`);
  if (pkg.dependencies?.['react-native'] || existsSync(`${dir}/pubspec.yaml`)) return { off: 'An app for a phone or a desktop' };
  if (!next && !existsSync(`${dir}/Dockerfile`)) {
    const src = [...files(dir)].map(text).join('\n');
    if (/'127\.0\.0\.1'|"127\.0\.0\.1[:"]|127\.0\.0\.1:3000 router/.test(src)) return { off: 'Answers the computer it runs on only, because it has no sign-in' };
    return { off: 'Runs on the platform of another company, or has no page of its own' };
  }
  const a = next ? { kind: 'next' } : {};
  const env = {};
  const secrets = new Set();
  const example = readdirSync(dir).find((f) => /^\.env(\.local)?\.example$/.test(f));
  for (const line of text(`${dir}/${example}`).split('\n')) {
    const m = /^([A-Z][A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (!m) continue;
    const [, k, v] = m;
    const value = v.replace(/\s+#.*$/, '').trim();
    if (ACCOUNT.test(k) && !value) return { off: `Needs an account of another company (${k})` };
    const group = OWN[k.split('_')[0]];
    if (group === 'ai') a.ai = true;
    if (group === 'stripe') a.stripe ??= true;
    if (k === 'STRIPE_WEBHOOK_SECRET' || k === 'PURPLEUME_WEBHOOK_SECRET') secrets.add(k);
    if (group || /^(PORT|HOST|HOSTNAME|PURPLEUME_(API|WEBHOOK)_SECRET)$/.test(k) || /^UPSTASH_/.test(k)) continue;
    if (/PASSCODE|_PASSWORD$/.test(k) && !/^REDIS/.test(k)) env[k] = 'demo-passcode';
    else if (k === 'APP_KEY') env[k] = 'base64:{secret64}';
    else if (k === 'DJANGO_ALLOWED_HOSTS') env[k] = '{host},localhost';
    else if (/^(APP_URL|SERVER_URL|ORIGIN|SITE_URL|PUBLIC_URL)$/.test(k)) env[k] = '{origin}';
    else if (k === 'CACHE_STORE') env[k] = 'file';
    else if (/^REDIS_/.test(k)) continue;
    else if (/(SECRET|KEY|KEY_BASE)$/.test(k) && !value) env[k] = '{secret}';
    else if (k === 'ROOM' || k === 'ROOMS' || /_ROOM$/.test(k)) env[k] = (value.split(',')[0] || 'demo') + '-{sid}';
    else if (value) env[k] = value;
  }
  if (example && /TRUST_PROXY/.test(text(`${dir}/${example}`))) env.TRUST_PROXY = '1';
  if (secrets.size) {
    a.secrets = [...secrets];
    const paths = new Set();
    for (const f of files(dir)) {
      const routed = /(?:^|[\\/])(?:server|routes)[\\/]((?:api[\\/])?webhooks[^.+]*?)(?:\.post\.ts|[\\/]\+server\.[jt]s)$/.exec(f) || /[\\/]app[\\/]routes[\\/](.*webhooks.*)\.tsx?$/.exec(f);
      if (routed) paths.add('/' + routed[1].replaceAll(/[\\.]/g, '/'));
      else if (next) {
        const p = /(?:^|[\\/])app[\\/](.*webhooks?.*)[\\/]route\.[jt]s$/.exec(f) || /[\\/]pages[\\/](.*webhooks?.*)\.[jt]s$/.exec(f);
        if (p) paths.add('/' + p[1].replaceAll('\\', '/'));
      } else for (const m of text(f).matchAll(/["'`](\/?[a-z0-9/_-]*webhooks?(?:\/[a-z0-9_-]+)*)\/?["'`]/g)) if (m[1].includes('/')) paths.add('/' + m[1].replace(/^\//, ''));
    }
    const s = [...paths].filter((p) => /stripe/.test(p));
    const u = [...paths].filter((p) => !/stripe/.test(p));
    if (secrets.has('PURPLEUME_WEBHOOK_SECRET') && u.length) a.webhook = u.sort((x, y) => x.length - y.length)[0];
    if (a.stripe && s.length) a.stripe = s[0];
  }
  if (Object.keys(env).length) a.env = env;
  a.a = a.b = '/';
  return a;
}

const all = {};
for (const e of readdirSync('.', { withFileTypes: true })) {
  if (!e.isDirectory() || /^(\.|catalog$|demo$|node_modules$)/.test(e.name) || Object.hasOwn(byHand, e.name)) continue;
  const a = look(e.name);
  const f = fixes[e.name];
  all[e.name] = f ? { ...a, ...f, ...(a.env || f.env ? { env: { ...a.env, ...f.env } } : {}) } : a;
  if (all[e.name].off) all[e.name] = { off: all[e.name].off };
}
const out = '{\n' + Object.entries(all).map(([k, v]) => ` ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n') + '\n}\n';
if (process.argv.includes('--check')) {
  if (text(OUT).replaceAll('\r\n', '\n') !== out) {
    console.error('demo/apps-more.json is out of date: run node demo/scan.mjs');
    process.exit(1);
  }
} else writeFileSync(OUT, out);
const off = Object.entries(all).filter(([, v]) => v.off);
console.log(`${Object.keys(all).length - off.length} to run, ${off.length} off, ${Object.keys(byHand).length} by hand`);

#!/usr/bin/env node
// Checks catalog/overviews/<name>.json against the rules of the example pages.
//
//   node catalog/check-overviews.mjs              every overview
//   node catalog/check-overviews.mjs name1 name2  only these
//   node catalog/check-overviews.mjs --missing    list catalog entries without an overview
//
// An overview is the text of an example page while the sample has no code yet
// (status "overview"). The site (purpleUme-go scripts/site/examples-gen.mjs)
// turns it into /examples/<name>/ and /ja/examples/<name>/.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OVERVIEWS = join(HERE, 'overviews');
const catalog = JSON.parse(readFileSync(join(HERE, 'samples.json'), 'utf8'));
const NAMES = new Set(catalog.samples.map((s) => s.name));

export const DOCS = [
  '/docs/', '/docs/quickstart/', '/docs/concepts/', '/docs/web-sdk/', '/docs/react-sdk/', '/docs/react-native-sdk/',
  '/docs/flutter-sdk/', '/docs/android-sdk/', '/docs/ios-sdk/', '/docs/server-sdks/', '/docs/join-from-server/',
  '/docs/webhooks/', '/docs/api/', '/docs/moderation/', '/docs/simulcast/', '/docs/messages/', '/docs/whip/',
  '/docs/whep/', '/docs/reconnection/', '/docs/roadmap/', '/pricing/', '/network-test/',
];

// The banned words of the site (scripts/site/site.config.mjs check) plus the
// rules of the example pages.
const BANNED_EN = ['fastest', 'best', 'guaranteed', 'guarantee', 'unlimited', 'SOC 2', 'SOC2', 'HIPAA', 'GDPR compliant', 'GDPR-compliant', 'detects CSAM', 'end-to-end encrypted', 'world-class', 'industry-leading', 'lowest latency', 'military-grade', 'bank-grade', '100%', 'zero downtime', 'never goes down', 'seamless', 'seamlessly', 'powerful', 'safe for kids', 'kid-safe', 'child-safe', 'coming soon', 'simply', 'easy', 'easily', 'honest', 'honestly'];
const BANNED_JA = ['最速', '最高の', '最高水準', '業界最高', '業界トップ', '業界をリード', '世界最高', '世界トップ', '保証します', '保証され', '無制限', '100%', '100％', 'ゼロダウンタイム', '決して止まらない', '絶対に止まらない', 'エンドツーエンド暗号化されています', 'エンドツーエンドで暗号化されています', 'CSAMを検出', '軍事レベル', '銀行レベル', '最低遅延', 'SOC 2', 'SOC2', 'HIPAA', 'GDPR準拠', '子どもでも安全', '子ども向けに安全', '準備中', '近日公開', 'シームレス', '簡単に', '手軽に', '正直'];
// Things the product does not have; an overview must not say it has them.
const CLAIMS_EN = [/\bCallKit\b(?![^.]*\b(?:not|no|own|yourself|app)\b)/i, /background blur/i, /virtual background/i, /\bUnity\b/, /server-side recording/i, /recording on the server/i, /end-to-end encryption/i];

const LIMITS = {
  title: [10, 75], description: [60, 165], keywords: [3, 6], lede: [80, 420], build: [4, 7], flow: [2, 7], apis: [3, 7], steps: [5, 8], notes: [1, 3],
};

function words(text) {
  return text.split(/\s+/).filter(Boolean).length;
}

function textOf(lang) {
  return [lang.title, lang.description, lang.lede, ...(lang.build || []), ...(lang.flow || []).map((f) => `${f.from} ${f.to} ${f.label}`), ...(lang.apis || []).map((a) => `${a.name} ${a.use}`), ...(lang.steps || []), ...(lang.notes || [])].join(' ');
}

export function checkOverview(name, ov) {
  const errs = [];
  const e = (m) => errs.push(`${name}: ${m}`);
  if (ov.name !== name) e(`"name" is ${JSON.stringify(ov.name)}`);
  if (!NAMES.has(name)) e('not in catalog/samples.json');
  for (const l of ['en', 'ja']) {
    const v = ov[l];
    if (!v || typeof v !== 'object') {
      e(`missing "${l}"`);
      continue;
    }
    for (const k of ['title', 'description', 'lede']) if (typeof v[k] !== 'string' || !v[k].trim()) e(`${l}.${k} missing`);
    for (const k of ['keywords', 'build', 'flow', 'apis', 'steps', 'notes']) if (!Array.isArray(v[k])) e(`${l}.${k} must be an array`);
    if (errs.length) continue;
    const [tmin, tmax] = LIMITS.title;
    if (l === 'en' && (v.title.length < tmin || v.title.length > tmax)) e(`en.title length ${v.title.length} (want ${tmin}-${tmax})`);
    if (l === 'en' && (v.description.length < LIMITS.description[0] || v.description.length > LIMITS.description[1])) e(`en.description length ${v.description.length}`);
    if (l === 'ja' && (v.description.length < 30 || v.description.length > 120)) e(`ja.description length ${v.description.length} (want 30-120)`);
    for (const k of ['keywords', 'build', 'flow', 'apis', 'steps', 'notes']) {
      const [a, b] = LIMITS[k];
      if (v[k].length < a || v[k].length > b) e(`${l}.${k} has ${v[k].length} items (want ${a}-${b})`);
    }
    for (const f of v.flow) if (!f || !f.from || !f.to || !f.label) e(`${l}.flow items need from, to, label`);
    const nodes = new Set(v.flow.flatMap((f) => [f.from, f.to]));
    if (nodes.size > 4) e(`${l}.flow has ${nodes.size} different boxes (want at most 4)`);
    for (const a of v.apis) {
      if (!a || !a.name || !a.doc || !a.use) e(`${l}.apis items need name, doc, use`);
      else if (!DOCS.includes(a.doc)) e(`${l}.apis doc ${a.doc} is not one of the allowed pages`);
    }
    const text = textOf(v);
    for (const w of l === 'en' ? BANNED_EN : BANNED_JA) {
      const hit = l === 'en' ? new RegExp(`(^|[^A-Za-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9])`, 'i').test(text) : text.includes(w);
      if (hit) e(`${l}: banned phrase "${w}"`);
    }
    if (l === 'ja' && /HIPAA/i.test(text)) e('ja: banned phrase');
    if (l === 'en') for (const re of CLAIMS_EN) if (re.test(text)) e(`en: mentions a feature the product does not have (${re})`);
    if (/\{\{|\}\}/.test(text)) e(`${l}: placeholders are not allowed`);
    if (/https?:\/\/(?!github\.com|purpleume\.com)/.test(text) && /\]\(https?:/.test(text)) e(`${l}: links to other sites are not allowed in the text`);
  }
  if (ov.en && !errs.length) {
    const n = words(textOf(ov.en));
    if (n < 300) e(`en has ${n} words (want 300 or more)`);
    const ja = textOf(ov.ja);
    if (ja.length < 700) e(`ja has ${ja.length} characters (want 700 or more)`);
  }
  // A finished product made from the example (a plugin in a directory): the
  // one place an overview links to another site, so only directories we list.
  if (ov.published !== undefined) {
    const p = ov.published;
    if (!p || typeof p !== 'object') e('"published" must be an object');
    else {
      if (typeof p.url !== 'string' || !/^https:\/\/wordpress\.org\/plugins\/[a-z0-9-]+\/$/.test(p.url)) e(`published.url ${JSON.stringify(p.url)} is not a WordPress.org plugin page`);
      for (const l of ['en', 'ja']) if (typeof p[l] !== 'string' || !p[l].trim() || /https?:|\]\(/.test(p[l])) e(`published.${l} must be plain text`);
    }
  }
  if (Array.isArray(ov.related)) for (const r of ov.related) if (!NAMES.has(r)) e(`related ${r} is not in the catalog`);
  return errs;
}

const isMain = process.argv[1] && /check-overviews\.mjs$/.test(process.argv[1]);
if (isMain) {
  const args = process.argv.slice(2);
  if (args.includes('--missing')) {
    const have = new Set(existsSync(OVERVIEWS) ? readdirSync(OVERVIEWS).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : []);
    const missing = catalog.samples.filter((s) => s.status === 'overview' && !have.has(s.name)).map((s) => s.name);
    console.log(`${missing.length} without an overview`);
    if (missing.length) console.log(missing.join('\n'));
    process.exit(0);
  }
  const files = args.length ? args.map((n) => `${n}.json`) : readdirSync(OVERVIEWS).filter((f) => f.endsWith('.json'));
  let bad = 0;
  for (const f of files) {
    const name = f.slice(0, -5);
    const path = join(OVERVIEWS, f);
    if (!existsSync(path)) {
      console.error(`${name}: no file`);
      bad++;
      continue;
    }
    let ov;
    try {
      ov = JSON.parse(readFileSync(path, 'utf8'));
    } catch (err) {
      console.error(`${name}: not JSON: ${err.message}`);
      bad++;
      continue;
    }
    const errs = checkOverview(name, ov);
    if (errs.length) {
      bad++;
      for (const m of errs) console.error(m);
    }
  }
  console.log(`${files.length - bad} of ${files.length} overviews pass`);
  process.exit(bad ? 1 : 0);
}

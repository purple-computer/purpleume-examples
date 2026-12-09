// merge-results.mjs <dir> <out.json>: gathers the results that check-sample.sh
// wrote (one <folder>.json each) into one file, the artifact ci-results.
// Environment: EVENT (the GitHub event), FOLDERS (the JSON list of folders the
// run checked), GITHUB_SHA, GITHUB_RUN_ID.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, out] = process.argv.slice(2);
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
const results = {};
for (const f of files) {
  const r = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  results[r.folder] = { ran: r.ran, ok: r.ok };
}
const event = process.env.EVENT || '';
const doc = {
  sha: process.env.GITHUB_SHA || '',
  run: process.env.GITHUB_RUN_ID || '',
  event,
  // A full run checks every folder; the site uses only full runs.
  full: event === 'schedule' || event === 'workflow_dispatch',
  finished: new Date().toISOString(),
  folders: JSON.parse(process.env.FOLDERS || '[]'),
  results,
};
writeFileSync(out, JSON.stringify(doc, null, 2) + '\n');
const bad = Object.entries(results).filter(([, r]) => !r.ok).map(([f]) => f);
const missing = doc.folders.filter((f) => !results[f]);
console.log(`${Object.keys(results).length} results; not passed: ${bad.join(', ') || 'none'}; no result: ${missing.join(', ') || 'none'}`);

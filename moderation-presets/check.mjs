// For a terminal or a scheduled CI job: compares a project's live settings
// with a preset, and applies it with --apply.
//
//   node --env-file=.env check.mjs broadcast           exit 1 when they differ
//   node --env-file=.env check.mjs broadcast --apply   send the differences
//
// The project is the one of PURPLEUME_API_SECRET; give each environment
// (staging, production) its own key and its own job.
import { PurpleumeClient } from '@purpleume/server';

import { diff, PRESETS, toPatch, view } from './lib/presets.js';

const [name, flag] = process.argv.slice(2);
const preset = PRESETS[name];
if (!preset) {
  console.error(`usage: node check.mjs <${Object.keys(PRESETS).join('|')}> [--apply]`);
  process.exit(2);
}
if (!process.env.PURPLEUME_API_SECRET) {
  console.error('Set PURPLEUME_API_SECRET (see .env.example)');
  process.exit(2);
}

const client = new PurpleumeClient({ apiSecret: process.env.PURPLEUME_API_SECRET });
const live = view(await client.moderation.getSettings());
const changes = diff(live, preset.settings);
// process.exitCode rather than process.exit(): the program ends by itself
// once the REST client's connections have closed.
if (changes.length === 0) {
  console.log(`The project matches ${name}.`);
} else {
  for (const c of changes) console.log(`${c.field}: ${c.before} -> ${c.after}`);
  if (flag === '--apply') {
    await client.moderation.updateSettings(toPatch(changes, preset.settings));
    console.log(JSON.stringify({ event: 'moderation_preset_applied', by: process.env.USER ?? process.env.USERNAME ?? 'cli', preset: name, changes, at: new Date().toISOString() }));
  } else {
    console.log(`${changes.length} field(s) differ from ${name}. Run again with --apply to send them.`);
    process.exitCode = 1;
  }
}

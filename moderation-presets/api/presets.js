// GET  /api/presets: the live settings, and for each preset what applying it
//      would change.
// POST /api/presets {"preset", "base"}: apply one preset. Admins only
//      (lib/admin.js).
//
// The page sends the preset's name and the live settings it showed (base).
// The function reads the live settings again, sends only the fields that
// differ from the preset with PATCH /v1/moderation/settings, and refuses when
// someone changed one of those fields since the page loaded.
import { json, readJson } from '../lib/http.js';
import { adminOnly } from '../lib/admin.js';
import { purpleume } from '../lib/purpleume.js';
import { conflicts, diff, PRESETS, toPatch, view } from '../lib/presets.js';

export async function GET(request) {
  return adminOnly(request, async () => {
    const live = view(await purpleume().moderation.getSettings());
    const presets = Object.entries(PRESETS).map(([name, p]) => ({ name, label: p.label, settings: view(p.settings), changes: diff(live, p.settings) }));
    return json({ live, presets });
  });
}

// purpleume:excerpt start
export async function POST(request) {
  return adminOnly(request, async () => {
    const body = await readJson(request);
    const preset = PRESETS[body?.preset];
    if (!preset) return json({ error: `preset: one of ${Object.keys(PRESETS).join(', ')}` }, 400);
    if (typeof body?.base !== 'object' || body.base === null) return json({ error: 'base: the settings the page showed' }, 400);

    const live = view(await purpleume().moderation.getSettings());
    const changes = diff(live, preset.settings);
    if (changes.length === 0) return json({ preset: body.preset, changes: [], settings: live });

    // Someone changed a field this preset would overwrite since the page loaded.
    const clash = conflicts(body.base, live, changes);
    if (clash.length) return json({ error: `changed by someone else: ${clash.join(', ')}`, settings: live }, 409);

    // Only the differing members, and in actions and thresholds only the
    // differing categories: everything else keeps its value.
    const patch = toPatch(changes, preset.settings);
    const after = view(await purpleume().moderation.updateSettings(patch));
    // Who applied which preset, and every field before and after. Keep this in your database.
    console.log(JSON.stringify({ event: 'moderation_preset_applied', by: 'admin', preset: body.preset, changes, at: new Date().toISOString() }));
    return json({ preset: body.preset, changes, patch, settings: after });
  });
}
// purpleume:excerpt end

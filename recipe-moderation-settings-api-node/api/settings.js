// GET  /api/settings: the moderation settings now.
// POST /api/settings {"base", "next"}: change them. Admins only (lib/admin.js).
//
// The page sends what it loaded (base) and what the admin chose (next). The
// function reads the live settings again, sends only the differences with
// PATCH /v1/moderation/settings, and refuses when someone else changed one of
// the same fields in between.
import { json, readJson } from '../lib/http.js';
import { adminOnly } from '../lib/admin.js';
import { purpleume } from '../lib/purpleume.js';
import { changes, conflicts, parseForm, view } from '../lib/settings.js';

export async function GET(request) {
  return adminOnly(request, async () => json({ settings: view(await purpleume().moderation.getSettings()) }));
}

// purpleume:excerpt start
export async function POST(request) {
  return adminOnly(request, async () => {
    const body = await readJson(request);
    const base = parseForm(body?.base);
    const next = parseForm(body?.next);
    if (base.error || next.error) return json({ error: base.error ?? next.error }, 400);

    const live = view(await purpleume().moderation.getSettings());
    const patch = changes(live, next);
    if (Object.keys(patch).length === 0) return json({ changes: {}, settings: live });

    // Another admin (or the dashboard) changed a field this save would overwrite.
    const clash = conflicts(base, live, patch);
    if (clash.length) return json({ error: `changed by someone else: ${clash.join(', ')}`, settings: live }, 409);

    // Members and categories left out of a PATCH keep their value.
    const after = view(await purpleume().moderation.updateSettings(patch));
    // Who changed what, before and after. Keep this in your database.
    console.log(JSON.stringify({ event: 'moderation_settings_changed', by: 'admin', changes: patch, before: live, after, at: new Date().toISOString() }));
    return json({ changes: patch, settings: after });
  });
}
// purpleume:excerpt end

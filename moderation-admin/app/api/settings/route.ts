import { settingsPatch } from '@/lib/rules';
import { adminOnly, audit, json, purpleume } from '@/lib/server';

// GET /api/settings: the project's moderation settings.
export async function GET() {
  return adminOnly(async () => json(await purpleume().moderation.getSettings()));
}

// PATCH /api/settings: changes the fields that are sent, and answers with the
// settings as they are now. They apply to rooms in progress too.
export async function PATCH(request: Request) {
  return adminOnly(async () => {
    const patch = settingsPatch(await request.json().catch(() => null));
    if (typeof patch === 'string') return json({ error: patch }, 400);
    const settings = await purpleume().moderation.updateSettings(patch);
    audit('update_settings', { patch });
    return json(settings);
  });
}

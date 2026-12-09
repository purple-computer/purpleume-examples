// POST /api/settings {"passcode"}: the project's moderation actions now.
// POST /api/settings {"passcode", "action"}: set the same action for every
// category (notify, blur or block), so the next run of the clip shows it.
//
// This changes the whole project, not one room: keep the demo on a project
// of its own, never on the one your users are on.
import { gate, json } from './_lib.js';
import { rest } from './_rest.js';

export const CATEGORIES = ['sexual', 'violence', 'dangerous'];
// disconnect removes the sender from the room; the demo keeps to the three
// that leave it in.
export const ACTIONS = ['notify', 'blur', 'block'];

/** What the page shows of the settings. */
export function view(s) {
  return {
    enabled: s.enabled,
    mode: s.mode ?? 'auto',
    failMode: s.failMode,
    // Categories that are absent use notify.
    actions: Object.fromEntries(CATEGORIES.map((c) => [c, s.actions?.[c] ?? 'notify'])),
  };
}

export async function POST(request) {
  const { response, body } = await gate(request);
  if (response) return response;

  if (body.action === undefined) return json({ settings: view(await rest().moderation.getSettings()) });
  if (!ACTIONS.includes(body.action)) return json({ error: `action: one of ${ACTIONS.join(', ')}` }, 400);

  const before = view(await rest().moderation.getSettings());
  // Categories are merged: only the actions change, every other setting stays.
  const after = view(await rest().moderation.updateSettings({ actions: Object.fromEntries(CATEGORIES.map((c) => [c, body.action])) }));
  // Who changed what. Keep this in your database.
  console.log(JSON.stringify({ event: 'moderation_actions_changed', before: before.actions, after: after.actions, at: new Date().toISOString() }));
  return json({ settings: after, before });
}

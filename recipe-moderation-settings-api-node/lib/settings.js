// The part of the moderation settings this page edits, and what changed.
// Names and values are those of the REST API (GET/PATCH /v1/moderation/settings).

export const CATEGORIES = ['sexual', 'violence', 'dangerous'];
export const ACTIONS = ['notify', 'blur', 'block', 'disconnect'];
export const MODES = ['auto', 'fixed'];

/**
 * The editable fields of the live settings. A category never set comes back
 * without a value and uses notify; a server without the mode field is auto.
 */
export function view(settings) {
  return {
    enabled: settings.enabled === true,
    mode: settings.mode ?? 'auto',
    actions: Object.fromEntries(CATEGORIES.map((c) => [c, settings.actions?.[c] ?? 'notify'])),
  };
}

/** The values from the page, checked, or an error message. */
export function parseForm(body) {
  if (typeof body?.enabled !== 'boolean') return { error: 'enabled: true or false' };
  if (!MODES.includes(body.mode)) return { error: `mode: ${MODES.join(' or ')}` };
  const actions = {};
  for (const c of CATEGORIES) {
    if (!ACTIONS.includes(body.actions?.[c])) return { error: `actions.${c}: one of ${ACTIONS.join(', ')}` };
    actions[c] = body.actions[c];
  }
  return { enabled: body.enabled, mode: body.mode, actions };
}

/**
 * The PATCH body: only the members that differ, and in actions only the
 * categories that differ. Empty when nothing changed.
 */
export function changes(from, to) {
  const patch = {};
  if (from.enabled !== to.enabled) patch.enabled = to.enabled;
  if (from.mode !== to.mode) patch.mode = to.mode;
  for (const c of CATEGORIES) {
    if (from.actions[c] !== to.actions[c]) (patch.actions ??= {})[c] = to.actions[c];
  }
  return patch;
}

/** The fields of `patch` whose live value is no longer what the page loaded. */
export function conflicts(base, live, patch) {
  const out = [];
  if ('enabled' in patch && base.enabled !== live.enabled) out.push('enabled');
  if ('mode' in patch && base.mode !== live.mode) out.push('mode');
  for (const c of Object.keys(patch.actions ?? {})) {
    if (base.actions[c] !== live.actions[c]) out.push(`actions.${c}`);
  }
  return out;
}

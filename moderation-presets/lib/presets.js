// The presets: one set of moderation settings per kind of app. Edit them here
// and review the change like any other code. Names and values are those of
// the REST API (GET/PATCH /v1/moderation/settings).
//
// A preset sets the fields that depend on the kind of app. The processing
// options (allowTokenOverride, allowRemoteProcessing, allowExternalProcessing)
// are a decision about your users' data, not about the kind of app: no preset
// touches them, so they keep what the dashboard has.

export const CATEGORIES = ['sexual', 'violence', 'dangerous'];
export const ACTIONS = ['notify', 'blur', 'block', 'disconnect'];

export const PRESETS = {
  // Strangers, one to one. A sexual flag ends the call for the publisher; a
  // closed fail mode keeps video from strangers off the screen while it
  // cannot be checked. violence and dangerous are less reliable during the
  // beta, so they blur or only notify.
  'random-chat': {
    label: 'Random chat between strangers',
    settings: {
      enabled: true,
      mode: 'auto',
      actions: { sexual: 'disconnect', violence: 'blur', dangerous: 'notify' },
      thresholds: { sexual: 0.7, violence: 0.8, dangerous: 0.8 },
      sources: ['camera', 'screen'],
      failMode: 'closed',
    },
  },
  // One to many. A flagged frame would reach every viewer, so the server
  // stops forwarding it (block) instead of trusting each viewer's app to
  // blur. Fixed mode (every second) suits a large audience on a paid plan.
  broadcast: {
    label: 'Broadcast to many viewers',
    settings: {
      enabled: true,
      mode: 'auto',
      actions: { sexual: 'block', violence: 'block', dangerous: 'notify' },
      thresholds: { sexual: 0.8, violence: 0.8, dangerous: 0.8 },
      sources: ['camera', 'screen'],
      failMode: 'closed',
    },
  },
  // Known students and a teacher. The lesson goes on while moderation is
  // unavailable (open), sexual is blocked, and the rest goes to the teacher
  // through the moderation event and webhook.
  class: {
    label: 'Class of known students',
    settings: {
      enabled: true,
      mode: 'auto',
      actions: { sexual: 'block', violence: 'notify', dangerous: 'notify' },
      thresholds: { sexual: 0.8, violence: 0.85, dangerous: 0.9 },
      sources: ['camera', 'screen'],
      failMode: 'open',
    },
  },
};

/**
 * The fields a preset sets, from the live settings, with the documented
 * defaults filled in: a category never set is notify at 0.8, no mode is auto,
 * no sources is both.
 */
export function view(settings) {
  return {
    enabled: settings.enabled === true,
    mode: settings.mode ?? 'auto',
    actions: Object.fromEntries(CATEGORIES.map((c) => [c, settings.actions?.[c] ?? 'notify'])),
    thresholds: Object.fromEntries(CATEGORIES.map((c) => [c, settings.thresholds?.[c] ?? 0.8])),
    sources: [...(settings.sources ?? ['camera', 'screen'])].sort(),
    failMode: settings.failMode ?? 'open',
  };
}

/** The settings as flat fields: "enabled", "actions.sexual", "sources" ... */
function flat(v) {
  const out = { enabled: v.enabled, mode: v.mode, failMode: v.failMode, sources: [...v.sources].sort().join(',') };
  for (const c of CATEGORIES) {
    out[`actions.${c}`] = v.actions[c];
    out[`thresholds.${c}`] = v.thresholds[c];
  }
  return out;
}

/** What would change from `from` to `to`: [{ field, before, after }]. */
export function diff(from, to) {
  const a = flat(view(from));
  const b = flat(view(to));
  return Object.keys(b)
    .filter((k) => a[k] !== b[k])
    .map((field) => ({ field, before: a[field], after: b[field] }));
}

/** The PATCH body for a diff: only those members, only those categories. */
export function toPatch(changes, target) {
  const t = view(target);
  const patch = {};
  for (const { field } of changes) {
    const [group, category] = field.split('.');
    if (category) (patch[group] ??= {})[category] = t[group][category];
    else patch[group] = t[group];
  }
  return patch;
}

/** The fields about to change whose live value is no longer what the page saw. */
export function conflicts(base, live, changes) {
  const a = flat(view(base));
  const b = flat(view(live));
  return changes.map((c) => c.field).filter((f) => a[f] !== b[f]);
}

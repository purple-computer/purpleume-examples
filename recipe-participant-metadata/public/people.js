// Names and roles from what the server wrote into each participant's token.
// Plain functions, used by index.html and by the tests.

export const ROLES = ['host', 'guest', 'viewer'];
export const BADGE = { host: 'Host', guest: 'Guest', viewer: 'Viewer' };

/**
 * The role and your user id from an identity of the form "<role>:<user id>".
 * The server is the only one that writes identities, so the page can trust
 * the role it reads here. Anything else (a participant from another app of
 * the same project, a WHIP publisher) is shown without a role.
 */
export function parseIdentity(identity) {
  const i = typeof identity === 'string' ? identity.indexOf(':') : -1;
  const role = i > 0 ? identity.slice(0, i) : '';
  if (!ROLES.includes(role)) return { role: null, userId: identity ?? '' };
  return { role, userId: identity.slice(i + 1) };
}

/** The title in the metadata JSON, or ''. Metadata is a string any token may carry. */
export function titleOf(metadata) {
  if (typeof metadata !== 'string' || !metadata) return '';
  try {
    const t = JSON.parse(metadata)?.title;
    return typeof t === 'string' ? t.slice(0, 40) : '';
  } catch {
    return '';
  }
}

/** Everything a tile or a list row shows for one SDK participant. */
export function describe(participant) {
  const { role, userId } = parseIdentity(participant.identity);
  const name = participant.name || userId || participant.identity;
  return {
    identity: participant.identity,
    role,
    badge: role ? BADGE[role] : '',
    name,
    title: titleOf(participant.metadata),
    isLocal: Boolean(participant.isLocal),
  };
}

/** Hosts, then guests, then viewers, then the rest; by name within each. */
export function sortPeople(people) {
  const rank = (p) => (p.role ? ROLES.indexOf(p.role) : ROLES.length);
  return [...people].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.identity.localeCompare(b.identity));
}

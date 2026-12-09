// Invites, in Upstash Redis when UPSTASH_REDIS_REST_URL is set, otherwise in
// memory. On Vercel every function instance has its own memory: set Upstash
// there, or a revoke on one instance is not seen by the others.
//
// An invite: { id, room, title, startsAt, email, name, createdAt, expiresAt,
//              mail: 'sent' | 'failed', revokedAt?, attendedAt? }

const KEEP_SECONDS = 60 * 60 * 24 * 30; // invites are forgotten 30 days after they are written

function redis() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url) return null;
  return async (...command) => {
    const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(command) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) throw new Error(`Upstash: ${body.error ?? res.status}`);
    return body.result;
  };
}

const memory = { invites: new Map(), rooms: new Map() };

export async function saveInvite(invite) {
  const r = redis();
  if (!r) {
    memory.invites.set(invite.id, invite);
    if (!memory.rooms.has(invite.room)) memory.rooms.set(invite.room, new Set());
    memory.rooms.get(invite.room).add(invite.id);
    return;
  }
  await r('SET', `invite:${invite.id}`, JSON.stringify(invite), 'EX', KEEP_SECONDS);
  await r('SADD', `room-invites:${invite.room}`, invite.id);
  await r('EXPIRE', `room-invites:${invite.room}`, KEEP_SECONDS);
}

export async function getInvite(id) {
  const r = redis();
  if (!r) return memory.invites.get(id) ?? null;
  const raw = await r('GET', `invite:${id}`);
  return raw ? JSON.parse(raw) : null;
}

/** Changes some fields of an invite; returns it, or null when there is none. */
export async function updateInvite(id, patch) {
  const invite = await getInvite(id);
  if (!invite) return null;
  const next = { ...invite, ...patch };
  await saveInvite(next);
  return next;
}

export async function invitesOfRoom(room) {
  const r = redis();
  const ids = r ? ((await r('SMEMBERS', `room-invites:${room}`)) ?? []) : [...(memory.rooms.get(room) ?? [])];
  const invites = await Promise.all(ids.map(getInvite));
  return invites.filter(Boolean).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

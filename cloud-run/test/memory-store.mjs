// A stand-in for store.mjs with the same methods, kept in memory. For the
// tests, and for trying the routes without Firestore.
export function memoryStore(rooms = {}) {
  const events = new Map();
  const presence = new Map();
  let cursor;
  return {
    rooms,
    events,
    presence,
    async roomAccess(room, uid) {
      const r = rooms[room];
      if (!r) return null;
      if ((r.hosts ?? []).includes(uid)) return { host: true };
      return (r.members ?? []).includes(uid) ? { host: false } : null;
    },
    async addEvent(evt, body) {
      if (events.has(evt.id)) return false;
      events.set(evt.id, { type: evt.type, created: evt.created, body });
      return true;
    },
    async setPresence(room, identity, p) {
      const key = `${room}/${identity}`;
      const old = presence.get(key);
      if (old && old.at > p.at) return;
      presence.set(key, p);
    },
    async getCursor() {
      return cursor;
    },
    async setCursor(since) {
      cursor = since;
    },
  };
}

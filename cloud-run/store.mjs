// Firestore, as this service uses it:
//
//   rooms/{room}                  { members: [uid], hosts: [uid] }  written by your app
//   rooms/{room}/presence/{id}    { online, at, reason }            written here from webhooks
//   events/{eventId}              the webhook events, one document per id
//   meta/catch-up                 { since }                         the catch-up cursor
//
// On Cloud Run the client finds the project and the credentials of the
// service's runtime service account by itself.
import { Firestore } from '@google-cloud/firestore';

// gRPC status of a create() on a document that exists.
const ALREADY_EXISTS = 6;

export function firestoreStore(db = new Firestore({ ignoreUndefinedProperties: true })) {
  return {
    /** null when the user may not enter the room, otherwise whether they host it. */
    async roomAccess(room, uid) {
      const snap = await db.collection('rooms').doc(room).get();
      if (!snap.exists) return null;
      const { members = [], hosts = [] } = snap.data();
      if (hosts.includes(uid)) return { host: true };
      return members.includes(uid) ? { host: false } : null;
    },

    /** Stores an event under its id. false when that id is already there. */
    async addEvent(evt, rawBody) {
      try {
        await db.collection('events').doc(evt.id).create({
          type: evt.type,
          created: evt.created,
          room: evt.data?.room?.name,
          identity: evt.data?.participant?.identity,
          body: rawBody,
        });
        return true;
      } catch (err) {
        if (err.code === ALREADY_EXISTS) return false;
        throw err;
      }
    },

    /** Sets a participant's presence, unless a later event already did. */
    async setPresence(room, identity, presence) {
      const ref = db.collection('rooms').doc(room).collection('presence').doc(identity);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        // Deliveries are not ordered: keep the state of the newest event.
        if (snap.exists && snap.data().at > presence.at) return;
        tx.set(ref, presence);
      });
    },

    async getCursor() {
      const snap = await db.collection('meta').doc('catch-up').get();
      return snap.exists ? snap.data().since : undefined;
    },

    async setCursor(since) {
      await db.collection('meta').doc('catch-up').set({ since });
    },
  };
}

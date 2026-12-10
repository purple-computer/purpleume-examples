// What this app asks of purpleUMe on the server: tokens, signed locally, and
// the REST API for the open calls and to close a call's room. Server-side only.
import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';

import { apiSecret } from './seal.js';

let signer: { secret: string; token: AccessToken } | undefined;
function accessToken(): AccessToken {
  const secret = apiSecret();
  if (signer?.secret !== secret) signer = { secret, token: new AccessToken({ apiSecret: secret }) };
  return signer.token;
}

export type Role = 'tech' | 'expert';

/** Rooms of this app: `assist-` and 12 hex digits. */
export const ROOM_PREFIX = 'assist-';

/**
 * The technician sends the rear camera and the microphone; the expert sends
 * the microphone only, so the technician's screen stays on the machine.
 * Both send messages: the expert's marks and the technician's "Got it". The
 * job travels in the technician's metadata, so the expert's list of open
 * calls needs nothing stored.
 */
export function assistToken(room: string, role: Role, person: { identity: string; name: string }, job = ''): string {
  return accessToken().mint({
    room,
    identity: person.identity,
    name: person.name,
    metadata: JSON.stringify(role === 'tech' ? { role, job } : { role }),
    ttl: 600, // seconds to join; the SDK asks for a new one when it reconnects
    grants: { publish: true, subscribe: true, sources: role === 'tech' ? ['camera', 'microphone'] : ['microphone'], message: true },
    maxResolution: '720p',
  });
}

/** What the server uses of the REST client; the tests pass a stand-in. */
export type Rest = Pick<PurpleumeClient, 'rooms' | 'participants'>;
let client: Rest | undefined;
export function rest(): Rest {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
export function setRest(c: Rest): void {
  client = c;
}

export type OpenCall = { room: string; job: string; technician: string; experts: number };

/** The calls with a technician in them now: the active rooms of this app, from the REST API. */
export async function openCalls(): Promise<OpenCall[]> {
  const out: OpenCall[] = [];
  for await (const room of rest().rooms.listAll()) {
    if (!room.name.startsWith(ROOM_PREFIX)) continue;
    const people = (await rest().participants.list(room.name, { limit: 50 }).catch(() => ({ data: [] }))).data;
    let tech: { name: string; job: string } | undefined;
    let experts = 0;
    for (const p of people) {
      let meta: { role?: string; job?: unknown } = {};
      try {
        meta = JSON.parse(p.metadata ?? '{}');
      } catch {
        // not one of ours
      }
      if (meta.role === 'tech') tech = { name: p.name ?? p.identity, job: typeof meta.job === 'string' ? meta.job : '' };
      if (meta.role === 'expert') experts++;
    }
    if (tech) out.push({ room: room.name, job: tech.job, technician: tech.name, experts });
  }
  return out;
}

/** Closes a room: everyone in it is disconnected. A room already over is fine. */
export async function closeRoom(room: string): Promise<void> {
  await rest()
    .rooms.close(room)
    .catch((err) => {
      if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
    });
}

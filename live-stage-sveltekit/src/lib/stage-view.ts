// What the video tiles show, shared by the viewer's page and the host's page.
// Only types come from the SDK here, so nothing of it loads during server
// rendering; watch.svelte.ts and host.svelte.ts import the SDK itself.
import type { LocalParticipant, ModerationAction, RemoteParticipant, Room, RoomEventName, TrackPublication } from '@purpleume/rtc';

export type Person = LocalParticipant | RemoteParticipant;

// The room object changes in place. These are the events after which the page
// has something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'moderationStatus',
  'trackModerationStatus',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
];

// The action of the latest flag of each track, by track id: the publication
// says that a track is flagged, the `moderation` event says what was done.
const actions = new WeakMap<Room, Map<string, ModerationAction>>();

/** Calls refresh when the room changes, and remembers moderation actions. */
export function watchRoom(room: Room, refresh: () => void): void {
  const byTrack = new Map<string, ModerationAction>();
  actions.set(room, byTrack);
  room.on('moderation', ({ publication, state, action }) => {
    if (state === 'flagged') byTrack.set(publication.sid, action);
    else byTrack.delete(publication.sid);
  });
  for (const event of REFRESH_ON) room.on(event, refresh);
}

/**
 * What moderation is doing to a video track, in words, or null when nothing.
 * The SDK blurs or blacks out the video by itself (see the README); this is
 * only the label on the tile.
 */
export function concealedLabel(room: Room, publication: TrackPublication | undefined): string | null {
  if (!publication) return null;
  if (publication.moderation === 'flagged') {
    const action = actions.get(room)?.get(publication.sid);
    if (action === 'blur') return 'blurred by moderation';
    if (action === 'notify') return 'flagged by moderation';
    return 'hidden by moderation';
  }
  // Fail mode closed: the server withholds video it cannot check.
  if (publication.moderation === 'unavailable') return room.moderationStatus.failMode === 'closed' ? 'hidden: moderation is unavailable' : null;
  if (publication.moderation === 'paused') return room.moderationStatus.failMode === 'closed' ? 'hidden: moderation is paused' : null;
  return null;
}

/**
 * The account's moderation is paused (the Free plan's monthly limit, or a
 * sign-up under review): no video is analysed until it resumes. See the README.
 */
export function moderationPaused(room: Room): boolean {
  const people = [room.localParticipant, ...room.remoteParticipants.values()];
  return people.some((p) => p.getPublication('camera')?.moderation === 'paused');
}

/**
 * Everyone who is on stage: the host, the OBS broadcast and the guests, that
 * is every participant who publishes something. Viewers publish nothing, so
 * they are not shown.
 */
export function onStage(room: Room, hostFirst: readonly string[] = ['host', 'studio']): Person[] {
  const people: Person[] = [...room.remoteParticipants.values()].filter((p) => p.publications.size > 0);
  if (room.localParticipant.publications.size > 0) people.push(room.localParticipant);
  const rank = (p: Person) => {
    const i = hostFirst.indexOf(p.identity);
    return i < 0 ? hostFirst.length : i;
  };
  return people.sort((a, b) => rank(a) - rank(b) || (a.name ?? '').localeCompare(b.name ?? ''));
}

/** POST with an optional JSON body. The cookies go with it. */
export function post(path: string, body?: unknown): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** The { error } of a failed answer, or a sentence with its status. */
export async function errorOf(res: Response): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error ?? `The server answered ${res.status}.`;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

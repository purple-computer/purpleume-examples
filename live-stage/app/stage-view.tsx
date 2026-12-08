'use client';

// The video tiles, shared by the viewer's page and the host's page.
import { useEffect, useRef } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import type { LocalParticipant, ModerationAction, RemoteParticipant, Room, RoomEventName, Track, TrackPublication } from '@purpleume/rtc';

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

/** Redraws the page when the room changes, and remembers moderation actions. */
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
  if (publication.moderation === 'unavailable') {
    // Fail mode closed: the server withholds video it cannot check.
    return room.moderationStatus.failMode === 'closed' ? 'hidden: moderation is unavailable' : null;
  }
  if (publication.moderation === 'paused') {
    // Fail mode closed: the server withholds video while moderation is paused.
    return room.moderationStatus.failMode === 'closed' ? 'hidden: moderation is paused' : null;
  }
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

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
export function spendingLimit(err: unknown): boolean {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

type Person = LocalParticipant | RemoteParticipant;

/**
 * Everyone who is on stage: the host, the OBS broadcast and the guests, that
 * is every participant who publishes something. Viewers publish nothing, so
 * they are not shown.
 */
export function onStage(room: Room, hostFirst: readonly string[]): Person[] {
  const people: Person[] = [...room.remoteParticipants.values()].filter((p) => p.publications.size > 0);
  if (room.localParticipant.publications.size > 0) people.push(room.localParticipant);
  const rank = (p: Person) => {
    const i = hostFirst.indexOf(p.identity);
    return i < 0 ? hostFirst.length : i;
  };
  return people.sort((a, b) => rank(a) - rank(b) || (a.name ?? '').localeCompare(b.name ?? ''));
}

export function StageGrid({ room, people, empty }: { room: Room; people: Person[]; empty: string }) {
  if (people.length === 0) return <p className="empty">{empty}</p>;
  return (
    <>
      {moderationPaused(room) && (
        <p role="status" className="paused">
          Moderation is paused, so video on this stage is not being checked right now.
        </p>
      )}
      <div className={`stage stage-${Math.min(people.length, 4)}`}>
        {people.map((p) => (
          <Tile key={p.sid} room={room} participant={p} />
        ))}
      </div>
    </>
  );
}

function Tile({ room, participant }: { room: Room; participant: Person }) {
  const camera = participant.getPublication('camera');
  const microphone = participant.getPublication('microphone');
  const label = concealedLabel(room, camera);
  const name = participant.isLocal ? 'You' : (participant.name ?? participant.identity);
  // Your own video was meant to be moderated and is not (the region offers
  // none, or the project keeps frames in the region). Worth telling.
  const unmoderated = participant.isLocal ? participant.unmoderatedReason : undefined;
  return (
    <figure data-identity={participant.identity} data-moderated={participant.isLocal ? String(participant.videoModerated) : undefined}>
      {camera?.track && !camera.muted ? <Media track={camera.track} /> : <div className="no-video" />}
      {/* You do not hear yourself. */}
      {!participant.isLocal && microphone?.track && <Media track={microphone.track} />}
      <figcaption>
        {name}
        {label && <span className="concealed"> - {participant.isLocal ? `your video is ${label}` : label}</span>}
        {unmoderated && <span className="note"> - your video is not moderated ({unmoderated})</span>}
      </figcaption>
    </figure>
  );
}

function Media({ track }: { track: Track }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // attach() is what lets the SDK blur or black out flagged video.
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);

  return track.kind === 'video' ? <video ref={ref} playsInline muted /> : <audio ref={ref} />;
}

export function message(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err);
}

export async function post(path: string, body?: unknown): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

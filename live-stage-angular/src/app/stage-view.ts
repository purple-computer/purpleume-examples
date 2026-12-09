// What the stage shows, shared by the viewer's page and the host's page: who
// is on stage, and what moderation is doing to each video.
import { Component, input } from '@angular/core';
import { PurpleumeError } from '@purpleume/rtc';
import type { LocalParticipant, ModerationAction, RemoteParticipant, Room, RoomEventName, Track, TrackPublication } from '@purpleume/rtc';

import { AttachTrackDirective } from './attach-track.directive';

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

/** Calls `refresh` when the room changes, and remembers moderation actions. */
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
 * The SDK blurs or blacks out the video by itself; this is only the label.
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

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
export function spendingLimit(err: unknown): boolean {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

export function message(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);
}

type Person = LocalParticipant | RemoteParticipant;

/** One tile of the stage, as plain values: a new object on every refresh. */
export interface StageTile {
  readonly sid: string;
  readonly identity: string;
  readonly name: string;
  readonly isLocal: boolean;
  readonly camera: Track | undefined;
  /** Undefined for yourself: you do not hear yourself. */
  readonly microphone: Track | undefined;
  readonly concealed: string | null;
  /** Why your own video is not moderated although it should be. */
  readonly unmoderated: string | undefined;
}

/** The stage of the room right now. */
export interface Stage {
  readonly tiles: readonly StageTile[];
  /** The account's moderation is paused: no video is analysed until it resumes. */
  readonly moderationPaused: boolean;
}

/**
 * Everyone who is on stage: the host, the OBS broadcast and the guests, that
 * is every participant who publishes something. Viewers publish nothing, so
 * they are not shown.
 */
export function stageOf(room: Room, hostFirst: readonly string[]): Stage {
  const people: Person[] = [...room.remoteParticipants.values()].filter((p) => p.publications.size > 0);
  if (room.localParticipant.publications.size > 0) people.push(room.localParticipant);
  const rank = (p: Person) => {
    const i = hostFirst.indexOf(p.identity);
    return i < 0 ? hostFirst.length : i;
  };
  people.sort((a, b) => rank(a) - rank(b) || (a.name ?? '').localeCompare(b.name ?? ''));
  const tiles = people.map((p): StageTile => {
    const camera = p.getPublication('camera');
    return {
      sid: p.sid,
      identity: p.identity,
      name: p.isLocal ? 'You' : (p.name ?? p.identity),
      isLocal: p.isLocal,
      camera: camera && !camera.muted ? camera.track : undefined,
      microphone: p.isLocal ? undefined : p.getPublication('microphone')?.track,
      concealed: concealedLabel(room, camera),
      unmoderated: p.isLocal ? p.unmoderatedReason : undefined,
    };
  });
  const all = [room.localParticipant, ...room.remoteParticipants.values()];
  return { tiles, moderationPaused: all.some((p) => p.getPublication('camera')?.moderation === 'paused') };
}

@Component({
  selector: 'app-stage-grid',
  imports: [AttachTrackDirective],
  template: `
    @if (stage().tiles.length === 0) {
      <p class="empty">{{ empty() }}</p>
    } @else {
      @if (stage().moderationPaused) {
        <p role="status" class="paused">Moderation is paused, so video on this stage is not being checked right now.</p>
      }
      <div class="stage" [class.stage-1]="stage().tiles.length === 1">
        @for (tile of stage().tiles; track tile.sid) {
          <figure [attr.data-identity]="tile.identity">
            @if (tile.camera) {
              <!-- attach() is what lets the SDK blur or black out flagged video. -->
              <video [appAttachTrack]="tile.camera" muted playsinline></video>
            } @else {
              <div class="no-video"></div>
            }
            @if (tile.microphone) {
              <audio [appAttachTrack]="tile.microphone"></audio>
            }
            <figcaption>
              {{ tile.name }}
              @if (tile.concealed) {
                <span class="concealed"> - {{ tile.isLocal ? 'your video is ' + tile.concealed : tile.concealed }}</span>
              }
              @if (tile.unmoderated) {
                <span class="note"> - your video is not moderated ({{ tile.unmoderated }})</span>
              }
            </figcaption>
          </figure>
        }
      </div>
    }
  `,
})
export class StageGridComponent {
  readonly stage = input.required<Stage>();
  readonly empty = input.required<string>();
}

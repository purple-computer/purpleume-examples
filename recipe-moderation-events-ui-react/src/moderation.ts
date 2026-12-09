import type { TrackState } from '@purpleume/react';
import type { ModerationEvent, ModerationStatusEvent, TrackModerationStatusEvent } from '@purpleume/rtc';

/**
 * What a tile shows for a video track, from its moderation state.
 *
 * - `cover`: a card over the video (block, disconnect). The SDK already shows
 *   black there; the card says why.
 * - `caption`: words over the video (blur). The SDK already blurs it; do not
 *   add a second blur.
 * - `badge`: a small note under the video (notify, not analysed, paused).
 */
export interface ModerationView {
  kind: 'cover' | 'caption' | 'badge';
  text: string;
}

// purpleume:excerpt start
export function moderationView(track: TrackState | undefined): ModerationView | null {
  if (!track) return null;
  switch (track.moderation) {
    case 'flagged': {
      const flag = track.flag;
      // Flagged before you joined: the SDK knows the state but not why.
      if (!flag) return { kind: 'cover', text: 'Hidden by moderation' };
      switch (flag.action) {
        case 'blur':
          return { kind: 'caption', text: `Blurred: ${flag.category}` };
        case 'block':
          return { kind: 'cover', text: `Hidden by moderation: ${flag.category}` };
        case 'disconnect':
          return { kind: 'cover', text: `Removed by moderation: ${flag.category}` };
        default:
          return { kind: 'badge', text: `Flagged: ${flag.category}` }; // notify: the video plays
      }
    }
    case 'unavailable':
      return { kind: 'badge', text: 'Not checked by moderation right now' };
    case 'paused': {
      const until = track.moderationPause?.resumesAt;
      return { kind: 'badge', text: `Not checked by moderation (paused${until ? ` until ${until.toLocaleDateString()}` : ''})` };
    }
    case 'clear':
      return { kind: 'badge', text: 'Checked' };
    default:
      return null; // off: not moderated
  }
}
// purpleume:excerpt end

/** A line for the side panel, from one of the three moderation events. */
export function describeModeration(e: ModerationEvent): string {
  const who = e.participant.name ?? e.participant.identity;
  switch (e.state) {
    case 'flagged':
      return `${who}: ${e.publication.source} flagged for ${e.category} (${e.action})`;
    case 'clear':
      return `${who}: ${e.publication.source} cleared (${e.category})`;
    case 'paused':
      return `${who}: moderation paused${e.reason ? ` (${e.reason})` : ''}`;
    case 'resumed':
      return `${who}: moderation resumed`;
    default:
      return `${who}: ${String((e as { state: string }).state)}`;
  }
}

export function describeTrackStatus(e: TrackModerationStatusEvent): string {
  const who = e.participant.name ?? e.participant.identity;
  if (e.moderation === 'unavailable') return `${who}: ${e.publication.source} not analysed (${e.reason ?? 'unknown'}, fail mode ${e.failMode})`;
  if (e.moderation === 'off') return `${who}: ${e.publication.source} no longer moderated`;
  return `${who}: ${e.publication.source} analysed again`;
}

export function describeRoomStatus(e: ModerationStatusEvent): string {
  return e.available ? `Moderation available${e.processedIn ? ` (in ${e.processedIn})` : ''}` : `Moderation unavailable (fail mode ${e.failMode})`;
}

// What a video tile shows for its moderation state, and the words for the
// log of moderation events.
//
// No SDK import: index.html passes publications and event payloads of
// `@purpleume/rtc`, and the tests pass plain objects with the same fields.
// States, actions and reasons may grow in later versions of the SDK, so every
// switch has a default.

/**
 * The verdicts of the call, per track sid: the category and the action of the
 * last `flagged` event. A publication knows that it is flagged
 * (`publication.moderation`) but not for what; the `moderation` event does.
 */
export function createFlags() {
  const flags = new Map();
  return {
    /** Keep or drop a verdict from a `moderation` event. */
    note(event) {
      const sid = event?.publication?.sid;
      if (!sid) return;
      if (event.state === 'flagged') flags.set(sid, { category: event.category, action: event.action });
      else if (event.state === 'clear') flags.delete(sid);
    },
    get: (sid) => flags.get(sid),
    forget: (sid) => flags.delete(sid),
  };
}

/**
 * What the tile shows for one video publication:
 * - `cover`: a card over the video (block, disconnect). The SDK already shows
 *   black there; the card says why.
 * - `caption`: words over the video (blur). The SDK already blurs the video;
 *   the words stay sharp because they are a separate element.
 * - `badge`: a small note on the video (notify, checked, not checked, paused).
 * Returns null when the track is not moderated.
 */
export function tileView(publication, flag) {
  if (!publication) return null;
  switch (publication.moderation) {
    case 'flagged':
      // Flagged before you joined: the state is known, the reason is not.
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
    case 'unavailable':
      return { kind: 'badge', text: 'Not checked by moderation right now' };
    case 'paused': {
      const until = publication.moderationPause?.resumesAt;
      return { kind: 'badge', text: `Not checked by moderation (paused${until ? ` until ${until.toISOString().slice(0, 10)}` : ''})` };
    }
    case 'clear':
      return { kind: 'badge', text: 'Checked' };
    default:
      return null; // off: not moderated
  }
}

/** The banner for your own camera, or null: your own video is moderated too. */
export function ownBanner(publication, flag) {
  if (publication?.moderation !== 'flagged') return null;
  switch (flag?.action) {
    case 'blur':
      return `Your camera was flagged for ${flag.category}. The others see it blurred.`;
    case 'block':
      return `Your camera was flagged for ${flag.category}. The others do not see it.`;
    case 'disconnect':
      return `Your camera was flagged for ${flag.category}.`;
    default:
      return flag ? `Your camera was flagged for ${flag.category}.` : 'Your camera is flagged by moderation.';
  }
}

const who = (participant) => participant?.name ?? participant?.identity ?? 'someone';

/** A line for the log, from a `moderation` event. */
export function describeModeration(e) {
  const source = e.publication?.source ?? 'video';
  switch (e.state) {
    case 'flagged':
      return `${who(e.participant)}: ${source} flagged for ${e.category} (${e.action})`;
    case 'clear':
      return `${who(e.participant)}: ${source} cleared (${e.category})`;
    case 'paused':
      return `${who(e.participant)}: moderation paused${e.reason ? ` (${e.reason})` : ''}`;
    case 'resumed':
      return `${who(e.participant)}: moderation resumed`;
    default:
      return `${who(e.participant)}: ${String(e.state)}`;
  }
}

/** A line for the log, from a `trackModerationStatus` event. */
export function describeTrackStatus(e) {
  const source = e.publication?.source ?? 'video';
  switch (e.moderation) {
    case 'unavailable':
      return `${who(e.participant)}: ${source} not analysed (${e.reason ?? 'unknown'}, fail mode ${e.failMode})`;
    case 'off':
      return `${who(e.participant)}: ${source} no longer moderated`;
    default:
      return `${who(e.participant)}: ${source} analysed again`;
  }
}

/** A line for the log, from a `moderationStatus` event. */
export function describeRoomStatus(e) {
  return e.available
    ? `Moderation available${e.processedIn ? ` (in ${e.processedIn})` : ''}`
    : `Moderation unavailable (fail mode ${e.failMode})`;
}

/** The status line: is your video analysed, and if not, why. */
export function statusLine({ videoModerated, unmoderatedReason }, roomStatus) {
  if (videoModerated) return 'Your video is checked by moderation.';
  if (unmoderatedReason) return `Your video is not checked by moderation (${unmoderatedReason}).`;
  if (roomStatus && !roomStatus.available) return `Moderation is unavailable in this room (fail mode ${roomStatus.failMode}).`;
  return 'Your video is not checked by moderation: it is off for this project.';
}

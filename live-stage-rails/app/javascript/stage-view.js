// The video tiles, shared by the viewer's page and the host's page. The room
// object changes in place; after each event that matters, render() brings the
// tiles in line with it.
import { PurpleumeError } from '@purpleume/rtc';

const REFRESH_ON = [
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

/** The identities shown first: the host in the browser, then the OBS broadcast. */
const HOST_FIRST = ['host', 'studio'];

/**
 * Draws the stage of `room` into `container` and keeps it up to date.
 * `onChange` runs after each redraw, for the page's own buttons.
 */
export function showStage(room, container, empty, onChange = () => {}) {
  // The action of the latest flag of each track, by track id: the publication
  // says that a track is flagged, the `moderation` event says what was done.
  const actions = new Map();
  room.on('moderation', ({ publication, state, action }) => {
    if (state === 'flagged') actions.set(publication.sid, action);
    else actions.delete(publication.sid);
  });

  const tiles = new Map(); // participant sid -> tile
  const paused = document.createElement('p');
  paused.className = 'paused';
  paused.setAttribute('role', 'status');
  paused.textContent = 'Moderation is paused, so video on this stage is not being checked right now.';
  const grid = document.createElement('div');
  const emptyNote = document.createElement('p');
  emptyNote.className = 'empty';
  emptyNote.textContent = empty;
  container.replaceChildren(paused, grid, emptyNote);

  function render() {
    const people = onStage(room);
    const seen = new Set();
    for (const p of people) {
      seen.add(p.sid);
      let tile = tiles.get(p.sid);
      if (!tile) tiles.set(p.sid, (tile = newTile(p)));
      updateTile(tile, room, p, actions);
    }
    for (const [sid, tile] of tiles) {
      if (seen.has(sid)) continue;
      tile.video.track?.detach(tile.video.element);
      tile.audio.track?.detach(tile.audio.element);
      tiles.delete(sid);
    }
    grid.className = `stage stage-${Math.min(people.length, 4)}`;
    grid.replaceChildren(...people.map((p) => tiles.get(p.sid).figure));
    emptyNote.hidden = people.length > 0;
    paused.hidden = people.length === 0 || !moderationPaused(room);
    onChange();
  }

  for (const event of REFRESH_ON) room.on(event, render);
  render();
  return render;
}

/**
 * Everyone who is on stage: the host, the OBS broadcast and the guests, that
 * is every participant who publishes something. Viewers publish nothing.
 */
export function onStage(room) {
  const people = [...room.remoteParticipants.values()].filter((p) => p.publications.size > 0);
  if (room.localParticipant.publications.size > 0) people.push(room.localParticipant);
  const rank = (p) => {
    const i = HOST_FIRST.indexOf(p.identity);
    return i < 0 ? HOST_FIRST.length : i;
  };
  return people.sort((a, b) => rank(a) - rank(b) || (a.name ?? '').localeCompare(b.name ?? ''));
}

function newTile(p) {
  const figure = document.createElement('figure');
  figure.dataset.identity = p.identity;
  const element = document.createElement('video');
  element.playsInline = true;
  element.muted = true;
  const off = document.createElement('div');
  off.className = 'no-video';
  const sound = document.createElement('audio');
  const caption = document.createElement('figcaption');
  figure.append(element, off, sound, caption);
  return { figure, caption, off, video: { element, track: null }, audio: { element: sound, track: null } };
}

/** Attaches `track` to the slot's element, or detaches what was there. */
function setTrack(slot, track) {
  if (slot.track === track) return;
  slot.track?.detach(slot.element);
  slot.track = track ?? null;
  // attach() is what lets the SDK blur or black out flagged video.
  if (track) track.attach(slot.element);
}

function updateTile(tile, room, p, actions) {
  const camera = p.getPublication('camera');
  const microphone = p.getPublication('microphone');
  const video = camera?.track && !camera.muted ? camera.track : null;
  setTrack(tile.video, video);
  tile.video.element.hidden = !video;
  tile.off.hidden = !!video;
  // You do not hear yourself.
  setTrack(tile.audio, p.isLocal ? null : microphone?.track);

  const label = concealedLabel(room, camera, actions);
  const parts = [p.isLocal ? 'You' : (p.name ?? p.identity)];
  if (label) parts.push(p.isLocal ? `your video is ${label}` : label);
  // Your own video was meant to be moderated and is not (the region offers
  // none, or the project keeps frames in the region). Worth telling.
  if (p.isLocal && p.unmoderatedReason) parts.push(`your video is not moderated (${p.unmoderatedReason})`);
  tile.caption.textContent = parts.join(' - ');
  tile.caption.className = label ? 'concealed' : '';
  if (p.isLocal) tile.figure.dataset.moderated = String(p.videoModerated);
}

/**
 * What moderation is doing to a video track, in words, or null when nothing.
 * The SDK blurs or blacks out the video by itself; this is only the label.
 */
function concealedLabel(room, publication, actions) {
  if (!publication) return null;
  if (publication.moderation === 'flagged') {
    const action = actions.get(publication.sid);
    if (action === 'blur') return 'blurred by moderation';
    if (action === 'notify') return 'flagged by moderation';
    return 'hidden by moderation';
  }
  // Fail mode closed: the server withholds video it cannot check.
  if (publication.moderation === 'unavailable' && room.moderationStatus.failMode === 'closed') return 'hidden: moderation is unavailable';
  if (publication.moderation === 'paused' && room.moderationStatus.failMode === 'closed') return 'hidden: moderation is paused';
  return null;
}

/**
 * The account's moderation is paused (the Free plan's monthly limit, or a
 * sign-up under review): no video is analysed until it resumes.
 */
function moderationPaused(room) {
  const people = [room.localParticipant, ...room.remoteParticipants.values()];
  return people.some((p) => p.getPublication('camera')?.moderation === 'paused');
}

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
export function spendingLimit(err) {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

export function message(err) {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err?.message ?? err);
}

export function post(path, body) {
  return fetch(path, {
    method: 'POST',
    headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

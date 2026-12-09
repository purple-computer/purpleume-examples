// The video tiles, shared by the viewer's page and the host's page.
import { PurpleumeError } from '@purpleume/rtc';

// The room object changes in place. These are the events after which the page
// has something new to show.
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

// The action of the latest flag of each track, by track id: the publication
// says that a track is flagged, the `moderation` event says what was done.
const actions = new WeakMap();

/** Redraws the page when the room changes, and remembers moderation actions. */
export function watchRoom(room, refresh) {
  const byTrack = new Map();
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
function concealedLabel(room, publication) {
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

/** The account's moderation is paused (the Free plan's monthly limit, or a sign-up under review). */
function moderationPaused(room) {
  return [room.localParticipant, ...room.remoteParticipants.values()].some((p) => p.getPublication('camera')?.moderation === 'paused');
}

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
export function spendingLimit(err) {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

export function message(err) {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : (err?.message ?? String(err));
}

/**
 * Everyone who is on stage: the host, the OBS broadcast and the guests, that
 * is every participant who publishes something. Viewers publish nothing.
 */
export function onStage(room, hostFirst = ['host', 'studio']) {
  const people = [...room.remoteParticipants.values()].filter((p) => p.publications.size > 0);
  if (room.localParticipant.publications.size > 0) people.push(room.localParticipant);
  const rank = (p) => {
    const i = hostFirst.indexOf(p.identity);
    return i < 0 ? hostFirst.length : i;
  };
  return people.sort((a, b) => rank(a) - rank(b) || (a.name ?? '').localeCompare(b.name ?? ''));
}

function media(el, track, kind) {
  if (el.track === track) return;
  el.track?.detach(el);
  // attach() is what lets the SDK blur or black out flagged video.
  if (track) track.attach(el);
  el.track = track;
  el.hidden = !track;
  if (kind === 'video') el.parentElement.querySelector('.no-video').hidden = Boolean(track);
}

/** Draws the stage into `area`: one tile per person on stage, with what moderation is doing. */
export function drawStage(area, room, empty) {
  const people = room ? onStage(room) : [];
  if (people.length === 0) {
    clearStage(area);
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = empty;
    area.replaceChildren(p);
    return;
  }
  let notice = area.querySelector('.paused');
  let grid = area.querySelector('.stage');
  if (!grid) {
    area.replaceChildren();
    notice = document.createElement('p');
    notice.className = 'paused';
    notice.setAttribute('role', 'status');
    notice.textContent = 'Moderation is paused, so video on this stage is not being checked right now.';
    grid = document.createElement('div');
    grid.className = 'stage';
    area.append(notice, grid);
  }
  notice.hidden = !moderationPaused(room);
  const keep = new Set();
  for (const p of people) {
    let fig = grid.querySelector(`figure[data-sid="${CSS.escape(p.sid)}"]`);
    if (!fig) {
      fig = document.createElement('figure');
      fig.dataset.sid = p.sid;
      fig.dataset.identity = p.identity;
      fig.innerHTML = '<video playsinline muted autoplay></video><div class="no-video"></div><audio></audio><figcaption></figcaption>';
    }
    grid.append(fig); // keeps the order of onStage
    keep.add(fig);
    const camera = p.getPublication('camera');
    const microphone = p.getPublication('microphone');
    media(fig.querySelector('video'), camera && !camera.muted ? camera.track : undefined, 'video');
    // You do not hear yourself.
    media(fig.querySelector('audio'), !p.isLocal ? microphone?.track : undefined, 'audio');
    const label = concealedLabel(room, camera);
    const parts = [p.isLocal ? 'You' : (p.name ?? p.identity)];
    if (label) parts.push(p.isLocal ? `your video is ${label}` : label);
    // Your own video was meant to be moderated and is not. Worth telling.
    if (p.isLocal && p.unmoderatedReason) parts.push(`your video is not moderated (${p.unmoderatedReason})`);
    fig.querySelector('figcaption').textContent = parts.join(' - ');
  }
  for (const fig of [...grid.children]) {
    if (keep.has(fig)) continue;
    for (const el of fig.querySelectorAll('video, audio')) el.track?.detach(el);
    fig.remove();
  }
}

export function clearStage(area) {
  for (const el of area.querySelectorAll('video, audio')) el.track?.detach(el);
  area.replaceChildren();
}

// Django's CSRF protection stays on: POSTs carry the csrftoken cookie's value.
const csrf = () => document.cookie.split('; ').find((c) => c.startsWith('csrftoken='))?.split('=')[1] ?? '';

export function post(path, data) {
  return fetch(path, {
    method: 'POST',
    headers: { 'X-CSRFToken': csrf(), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data),
    credentials: 'same-origin',
  });
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

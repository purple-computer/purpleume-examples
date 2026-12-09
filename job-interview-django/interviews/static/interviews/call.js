// Pieces shared by the interviewer's and the candidate's pages.
import { PurpleumeError } from '@purpleume/rtc';

/** The recorder is a participant too; it publishes nothing and gets no tile. */
export const RECORDER_IDENTITY = 'recorder';

// Django's CSRF protection stays on: requests carry the csrftoken cookie's value.
const csrf = () => document.cookie.split('; ').find((c) => c.startsWith('csrftoken='))?.split('=')[1] ?? '';

/** A JSON request to the Django views; throws with the view's error message. */
export async function call(path, method = 'POST', data) {
  const res = await fetch(path, {
    method,
    headers: { 'X-CSRFToken': csrf(), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data),
    credentials: 'same-origin',
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

export function describe(err) {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : (err?.message ?? String(err));
}

/**
 * Draws one tile per participant except the recorder, and plays remote
 * microphones in hidden <audio> elements. `caption(participant)` returns the
 * figcaption's children.
 */
export function render(room, tilesEl, audioEl, caption) {
  const people = [room.localParticipant, ...room.remoteParticipants.values()].filter((p) => p.identity !== RECORDER_IDENTITY);
  const keep = new Set();
  for (const p of people) {
    let fig = tilesEl.querySelector(`figure[data-identity="${CSS.escape(p.identity)}"]`);
    if (!fig) {
      fig = document.createElement('figure');
      fig.className = 'tile';
      fig.dataset.identity = p.identity;
      const video = document.createElement('video');
      video.autoplay = true;
      video.playsInline = true;
      video.muted = true;
      fig.append(video, document.createElement('figcaption'));
      tilesEl.append(fig);
    }
    keep.add(fig);
    const cam = p.getPublication('camera');
    const track = cam && !cam.muted ? cam.track : undefined;
    const video = fig.querySelector('video');
    if (fig.track !== track) {
      fig.track?.detach(video);
      if (track) track.attach(video);
      fig.track = track;
    }
    fig.querySelector('figcaption').replaceChildren(...caption(p));
  }
  for (const fig of [...tilesEl.children]) {
    if (keep.has(fig)) continue;
    fig.track?.detach(fig.querySelector('video'));
    fig.remove();
  }

  const mics = new Map();
  for (const p of room.remoteParticipants.values()) {
    const mic = p.getPublication('microphone');
    if (mic?.track) mics.set(mic.track.sid, mic.track);
  }
  for (const el of [...audioEl.children]) {
    if (mics.has(el.dataset.sid)) continue;
    el.track.detach(el);
    el.remove();
  }
  for (const [sid, track] of mics) {
    if (audioEl.querySelector(`[data-sid="${CSS.escape(sid)}"]`)) continue;
    const el = track.attach();
    el.dataset.sid = sid;
    el.track = track;
    audioEl.append(el);
  }
  // "Recording" for everyone while the recorder is in the room.
  return room.remoteParticipants.has(RECORDER_IDENTITY);
}

export function clear(tilesEl, audioEl) {
  for (const fig of tilesEl.children) fig.track?.detach(fig.querySelector('video'));
  tilesEl.replaceChildren();
  for (const el of audioEl.children) el.track?.detach(el);
  audioEl.replaceChildren();
}

export const REFRESH_ON = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted'];

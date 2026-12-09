// The call, shared by the interviewer's and the candidate's pages: joins with
// the browser SDK, publishes the camera and microphone, and keeps one tile per
// person. The recorder is a participant too; it publishes nothing and gets no
// tile, but everyone sees "Recording" while it is in the room.
import { PurpleumeError, Room } from '@purpleume/rtc';
import { RECORDER_IDENTITY } from './panel.js';

export const describe = (err) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err?.message ?? err));

/**
 * @param {object} o
 * @param {() => Promise<string>} o.getToken   called to join and on every reconnect
 * @param {HTMLElement} o.tiles                where the tiles go
 * @param {boolean} [o.messages]               open the message channel (interviewers)
 * @param {(caption: HTMLElement, p: object) => void} [o.caption]  fills a tile's caption
 * @param {(room: Room) => void} [o.onChange]  someone joined or left
 * @param {(reason: string, err?: Error) => void} o.onEnd  the call ended
 */
export async function joinCall(o) {
  const room = await Room.connect(await o.getToken(), { getToken: o.getToken, messages: o.messages ?? false });
  const tiles = new Map();

  function tile(p) {
    if (p.identity === RECORDER_IDENTITY) return null;
    let fig = tiles.get(p.identity);
    if (!fig) {
      fig = document.createElement('figure');
      fig.className = 'tile';
      fig.dataset.identity = p.identity;
      const off = document.createElement('div');
      off.className = 'off';
      off.textContent = 'Camera off';
      const caption = document.createElement('figcaption');
      (o.caption ?? ((c, x) => (c.textContent = x.name ?? x.identity)))(caption, p);
      fig.append(off, caption);
      tiles.set(p.identity, fig);
      o.tiles.append(fig);
    }
    return fig;
  }
  function showVideo(p, track) {
    const fig = tile(p);
    if (!fig) return;
    fig.querySelector('video')?.remove();
    const video = track.attach();
    video.muted = true;
    fig.prepend(video);
    fig.querySelector('.off').hidden = true;
  }
  function subscribed(participant, track) {
    if (track.kind === 'video') return showVideo(participant, track);
    // Audio plays from an element that is not shown.
    const el = track.attach();
    el.hidden = true;
    document.body.append(el);
  }

  room.on('participantJoined', ({ participant }) => {
    tile(participant);
    o.onChange?.(room);
  });
  room.on('participantLeft', ({ participant }) => {
    tiles.get(participant.identity)?.remove();
    tiles.delete(participant.identity);
    o.onChange?.(room);
  });
  room.on('trackSubscribed', ({ participant, track }) => subscribed(participant, track));
  room.on('trackUnsubscribed', ({ participant, track }) => {
    track.detach().forEach((el) => el.remove());
    if (track.kind === 'video') {
      const fig = tiles.get(participant.identity);
      if (fig) fig.querySelector('.off').hidden = false;
    }
  });
  room.on('disconnected', ({ reason, error }) => {
    for (const fig of tiles.values()) fig.remove();
    tiles.clear();
    o.onEnd(reason, error);
  });

  // People already in the room, and tracks subscribed before the handlers above.
  tile(room.localParticipant);
  for (const p of room.remoteParticipants.values()) {
    tile(p);
    for (const pub of p.publications.values()) if (pub.track) subscribed(p, pub.track);
  }
  o.onChange?.(room);

  try {
    const camera = await room.localParticipant.publishCamera();
    showVideo(room.localParticipant, camera.track);
    await room.localParticipant.publishMicrophone();
  } catch (err) {
    console.warn(`Camera or microphone: ${describe(err)}`);
  }
  return room;
}

/** Whether the recorder is in the room. */
export const recorderIn = (room) => [...room.remoteParticipants.values()].some((p) => p.identity === RECORDER_IDENTITY);

export async function api(path, method = 'GET', body) {
  const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

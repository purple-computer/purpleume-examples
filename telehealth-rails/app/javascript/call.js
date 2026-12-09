// The visit itself, the same for both sides: the other person large, yourself
// small, mute buttons and a chat, with @purpleume/rtc from the import map.
import { PurpleumeError, Room } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
// Rails checks this on every POST and DELETE (protect_from_forgery). Signing
// in starts a new session with a new token: the pages call setCsrf with it.
let csrf = document.querySelector('meta[name="csrf-token"]')?.content;
export const setCsrf = (token) => { if (token) csrf = token; };
export const csrfToken = () => csrf;

export const message = (err) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err?.message ?? err));

/**
 * Joins the visit and draws it into the #call section of the page.
 * `other` is the name shown for the other side; `onEnded(reason)` runs once
 * when the call is over for this page.
 */
/** fetch for the JSON routes: the CSRF token in a header, the error from the body. */
export async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { accept: 'application/json', 'content-type': 'application/json', 'x-csrf-token': csrf },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return {};
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}.`);
  return data;
}

export async function startCall(token, { getToken, other, onEnded }) {
  const room = await Room.connect(token, { getToken, messages: true });
  const status = (text) => void ($('call-status').textContent = text);
  const elements = new WeakMap();
  const media = (track) => {
    if (!elements.has(track)) {
      const el = track.attach();
      if (track.kind === 'video') el.muted = true;
      elements.set(track, el);
    }
    return elements.get(track);
  };
  const draw = () => {
    const peer = [...room.remoteParticipants.values()][0];
    const cam = peer?.getPublication('camera');
    const mic = peer?.getPublication('microphone');
    const children = [cam?.track && !cam.muted ? media(cam.track) : Object.assign(document.createElement('div'), { className: 'no-video' })];
    if (mic?.track) children.push(media(mic.track));
    children.push(Object.assign(document.createElement('figcaption'), { textContent: other + (mic?.muted ? ' (muted)' : '') }));
    $('peer').replaceChildren(...children);
    const mine = room.localParticipant.getPublication('camera');
    $('self').replaceChildren(mine?.track ? media(mine.track) : Object.assign(document.createElement('div'), { className: 'no-video' }), Object.assign(document.createElement('figcaption'), { textContent: 'You' }));
    if (room.state === 'connected') status(peer ? `In the visit with ${other}.` : `Waiting for ${other} to join...`);
  };
  for (const e of ['participantJoined', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackPublished']) room.on(e, draw);
  room.on('participantLeft', ({ reason }) => {
    draw();
    status(`${other} left the visit${reason === 'left' ? '' : ` (${reason})`}. They can come back while the visit is open.`);
  });
  // The SDK reconnects by itself; say so, so that nobody hangs up meanwhile.
  room.on('reconnecting', () => status('Your connection dropped. Reconnecting...'));
  room.on('reconnected', draw);
  room.on('playbackBlocked', () => void ($('sound').hidden = false));
  room.on('message', ({ payload, topic, from }) => {
    if (topic === 'chat' && from) addLine(other, payload);
  });
  room.on('disconnected', ({ reason }) => {
    $('call').hidden = true;
    onEnded(reason);
  });

  $('call').hidden = false;
  $('sound').onclick = async () => {
    await room.resumePlayback();
    $('sound').hidden = true;
  };
  const toggle = (source, button, on, off) => async () => {
    const pub = room.localParticipant.getPublication(source);
    if (!pub) return;
    await room.localParticipant.setMuted(source, !pub.muted);
    button.textContent = pub.muted ? on : off;
  };
  $('mute').onclick = toggle('microphone', $('mute'), 'Unmute', 'Mute');
  $('camera').onclick = toggle('camera', $('camera'), 'Camera on', 'Camera off');
  $('chat-form').onsubmit = async (event) => {
    event.preventDefault();
    const text = $('chat-input').value.trim().slice(0, 500);
    if (!text) return;
    try {
      await send(room, text);
      addLine('You', text);
      $('chat-input').value = '';
    } catch (err) {
      status(`The message was not sent: ${message(err)}`);
    }
  };
  draw();
  await room.localParticipant.publishCamera();
  await room.localParticipant.publishMicrophone();
  draw();
  return room;
}

/**
 * Sends a chat line. Right after joining, the message channel can still be
 * opening and the send fails with not_connected: wait a little and try again.
 */
async function send(room, text) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await room.sendMessage(text, { topic: 'chat' });
    } catch (err) {
      if (!(err instanceof PurpleumeError) || err.code !== 'not_connected' || attempt === 4) throw err;
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
}

function addLine(who, text) {
  const li = document.createElement('li');
  li.append(Object.assign(document.createElement('b'), { textContent: `${who}: ` }), text);
  $('lines').append(li);
}

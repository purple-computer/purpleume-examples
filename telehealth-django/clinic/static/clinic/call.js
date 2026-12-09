// The visit itself, for both sides: join with @purpleume/rtc, show the other
// person's video, send camera and microphone, and the chat on the topic "chat".
import { PurpleumeError, Room } from '@purpleume/rtc';

const $ = (selector) => document.querySelector(selector);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Django's CSRF protection stays on: every POST sends the csrftoken cookie's
// value in the X-CSRFToken header.
export function csrfToken() {
  return document.cookie.split('; ').find((c) => c.startsWith('csrftoken='))?.split('=')[1] ?? '';
}

export function post(url) {
  return fetch(url, { method: 'POST', headers: { accept: 'application/json', 'X-CSRFToken': csrfToken() }, credentials: 'same-origin' });
}

/** Returns a getToken function for Room.connect: the server decides the room and the identity. */
export function tokenFrom(url) {
  return async () => {
    const res = await post(url);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `token: HTTP ${res.status}`);
    return body.token;
  };
}

export function describe(err) {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err?.message ?? err);
}

/**
 * Joins the visit. onEnded(text) is called once when the call is over: the
 * clinician ended it (rooms.close), or the connection could not be kept.
 */
export async function joinVisit(getToken, onEnded) {
  // With getToken, the SDK fetches a new token by itself when it reconnects.
  const room = await Room.connect(await getToken(), { getToken, messages: true });
  window.room = room; // for the browser console
  $('#call').hidden = false;

  const remoteVideo = $('#remote video');
  room.on('trackSubscribed', ({ participant, track }) => {
    $('#remote-name').textContent = participant.name ?? participant.identity;
    if (track.kind === 'video') {
      track.attach(remoteVideo);
      remoteVideo.hidden = false;
      $('#remote .no-video').hidden = true;
    } else {
      const audio = track.attach();
      audio.hidden = true;
      document.body.append(audio);
    }
  });
  room.on('trackUnsubscribed', ({ track }) => {
    track.detach().forEach((el) => { if (el !== remoteVideo) el.remove(); });
    if (track.kind === 'video') {
      remoteVideo.hidden = true;
      $('#remote .no-video').hidden = false;
    }
  });
  room.on('reconnecting', () => { $('#reconnecting').hidden = false; });
  room.on('reconnected', () => { $('#reconnecting').hidden = true; });
  room.on('message', ({ payload, from, topic }) => {
    if (topic !== 'chat' || !from) return;
    // The name comes from the sender's token.
    const sender = [...room.remoteParticipants.values()].find((p) => p.identity === from.identity);
    addLine(sender?.name ?? from.identity, payload);
  });
  room.on('messagesState', updateChat);
  room.on('disconnected', ({ reason }) => {
    $('#call').hidden = true;
    onEnded(reason === 'room_closed' || reason === 'kicked' ? 'The visit has ended.' : `The call ended: ${reason}.`);
  });

  const camera = await room.localParticipant.publishCamera();
  camera.track.attach($('#local video'));
  $('#local video').hidden = false;
  $('#local .no-video').hidden = true;
  await room.localParticipant.publishMicrophone();

  const form = $('#chat-form');
  const input = form.querySelector('input');
  function updateChat() {
    const open = room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages;
    input.disabled = !open;
    form.querySelector('button').disabled = !open;
  }
  updateChat();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim().slice(0, 500);
    if (!text) return;
    input.value = '';
    try {
      await send(room, text);
      addLine('You', text);
    } catch (err) {
      addLine('Not sent', describe(err));
    }
  });

  // Leaving the page leaves the call and turns the camera off.
  window.addEventListener('pagehide', () => void room.disconnect());
  return room;
}

async function send(room, text) {
  try {
    await room.sendMessage(text, { topic: 'chat' });
  } catch (err) {
    // Just after messages open, the first send can still meet not_connected:
    // try once more a moment later.
    if (!(err instanceof PurpleumeError && err.code === 'not_connected')) throw err;
    await sleep(500);
    await room.sendMessage(text, { topic: 'chat' });
  }
}

function addLine(who, text) {
  const li = document.createElement('li');
  const b = document.createElement('b');
  b.textContent = `${who}:`;
  // Text is set as text, never as HTML.
  li.append(b, ' ', text);
  $('#lines').append(li);
  $('#lines').scrollTop = $('#lines').scrollHeight;
}

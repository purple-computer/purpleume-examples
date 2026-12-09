// The candidate's page: device check, the recording notice and consent, the
// call, and "Recording" while the recorder is in the room.
import { Room } from '@purpleume/rtc';

import { call, clear, describe, REFRESH_ON, render } from './call.js';

const $ = (id) => document.getElementById(id);
const id = JSON.parse($('interview-id').textContent);
// The key of the link is after #: it never reached the server with the page.
const key = new URLSearchParams(location.hash.slice(1)).get('k');
const show = (text) => ($('status').textContent = text);
let room = null;
let preview = null;

const getToken = async () => (await call(`/api/interviews/${id}/token`, 'POST', { key })).token;

async function startPreview() {
  try {
    preview = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    $('preview').srcObject = preview;
    show('Camera and microphone work.');
  } catch (err) {
    show(`Camera or microphone not available: ${err.name}`);
  }
}

function draw() {
  if (!room) return;
  const recording = render(room, $('tiles'), $('audio'), (p) => [`${p.name ?? p.identity} ${p.isLocal ? '(you)' : ''}`]);
  $('rec-badge').hidden = !recording;
  $('mute').textContent = room.localParticipant.getPublication('microphone')?.muted ? 'Unmute' : 'Mute';
}

$('join').onclick = async () => {
  $('join').disabled = true;
  try {
    if ($('consent').checked) await call(`/api/interviews/${id}/consent`, 'POST', { key, consent: true });
    preview?.getTracks().forEach((t) => t.stop());
    room = await Room.connect(await getToken(), { getToken });
  } catch (err) {
    $('join').disabled = false;
    return show(describe(err));
  }
  window.room = room;
  for (const event of REFRESH_ON) room.on(event, draw);
  room.on('playbackBlocked', () => ($('sound').hidden = false));
  room.on('disconnected', ({ reason }) => {
    clear($('tiles'), $('audio'));
    room = null;
    $('call').hidden = true;
    $('before').hidden = false;
    $('join').disabled = false;
    show(reason === 'kicked' ? 'You were removed from the interview.' : `Left: ${reason}`);
    void startPreview();
  });
  $('before').hidden = true;
  $('call').hidden = false;
  show('');
  try {
    await room.localParticipant.publishCamera();
    await room.localParticipant.publishMicrophone();
  } catch (err) {
    show(describe(err));
  }
  draw();
};
$('leave').onclick = () => void room?.disconnect();
$('mute').onclick = async () => {
  const mic = room?.localParticipant.getPublication('microphone');
  if (mic) await room.localParticipant.setMuted('microphone', !mic.muted).catch((err) => show(describe(err)));
  draw();
};
$('sound').onclick = () => void room?.resumePlayback().then(() => ($('sound').hidden = room.playbackBlockedElements.length === 0));

if (!key) {
  show('Open the link exactly as you received it.');
} else {
  $('join').disabled = false;
  void startPreview();
}

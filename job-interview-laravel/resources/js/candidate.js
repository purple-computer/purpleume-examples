// The candidate's page: device check, the recording notice and consent, and
// the call. The key of the link is after #: it never reaches the server with
// the page request, and the page sends it only with the token request.
import { api, describe, joinCall, recorderIn } from './call.js';

const $ = (id) => document.getElementById(id);
const id = location.pathname.split('/')[2];
const key = new URLSearchParams(location.hash.slice(1)).get('k');
let room = null;
let preview = null;

const getToken = async () => (await api(`/api/interviews/${id}/token`, 'POST', { key })).token;

// Device check: the camera and microphone before joining.
async function startPreview() {
  try {
    preview = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    $('preview').srcObject = preview;
    $('status').textContent = 'Camera and microphone work.';
  } catch (err) {
    $('status').textContent = `Camera or microphone not available: ${err.name}`;
  }
}
function stopPreview() {
  preview?.getTracks().forEach((t) => t.stop());
  preview = null;
}

$('join').onclick = async () => {
  $('join').disabled = true;
  try {
    if ($('consent').checked) await api(`/api/interviews/${id}/consent`, 'POST', { key, consent: true });
    // The SDK opens the camera itself.
    stopPreview();
    room = await joinCall({
      getToken,
      tiles: $('tiles'),
      caption: (el, p) => (el.textContent = `${p.name ?? p.identity} ${p.isLocal ? '(you)' : ''}`),
      onChange: (r) => ($('rec-badge').hidden = !recorderIn(r)),
      onEnd: (reason, err) => {
        room = null;
        $('call').hidden = true;
        $('before').hidden = false;
        $('join').disabled = false;
        $('status').textContent = reason === 'kicked' ? 'You were removed from the interview.' : err ? describe(err) : `Left: ${reason}`;
        void startPreview();
      },
    });
    room.on('playbackBlocked', () => ($('play').hidden = false));
    $('before').hidden = true;
    $('call').hidden = false;
  } catch (err) {
    $('join').disabled = false;
    $('status').textContent = describe(err);
    if (!preview) void startPreview();
  }
};
$('leave').onclick = () => void room?.disconnect();
$('mute').onclick = async () => {
  const mic = room?.localParticipant.getPublication('microphone');
  if (!mic) return;
  await room.localParticipant.setMuted('microphone', !mic.muted);
  $('mute').textContent = mic.muted ? 'Unmute' : 'Mute';
};
$('play').onclick = async () => {
  await room?.resumePlayback();
  $('play').hidden = true;
};

if (!key) {
  $('no-key').hidden = false;
} else {
  $('before').hidden = false;
  void startPreview();
}

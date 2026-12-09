// Plays the room over WHEP with the browser's own WebRTC: no SDK. One HTTP
// POST carries the offer and returns the answer; one DELETE ends the session.
const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };
const video = $('video');

let pc = null;
let session = null; // the URL from the Location header: the only way to stop the session
let retryTimer = null;
let retryDelay = 1000;
let watching = false; // the user wants to watch

async function getToken() {
  const res = await fetch('/viewer-token');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

// The answer must be complete, so wait until the browser has gathered all of
// its ICE candidates before sending the offer.
function iceGatheringComplete(pc, timeoutMs = 2000) {
  return new Promise((done) => {
    if (pc.iceGatheringState === 'complete') return done();
    const timer = setTimeout(done, timeoutMs); // send what there is
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') { clearTimeout(timer); done(); }
    });
  });
}

class WhepError extends Error {
  constructor(status, text) {
    // Error bodies are plain text: "code: human readable message".
    super(text || `HTTP ${status}`);
    this.status = status;
  }
}

// purpleume:excerpt start
async function start() {
  const { token, whepUrl } = await getToken();

  const peer = new RTCPeerConnection();
  pc = peer;
  // One section per track to play: here one video and one audio. They play the
  // first publisher who sends both. Add ?identity=... to whepUrl to choose who.
  const videoSection = peer.addTransceiver('video', { direction: 'recvonly' });
  const audioSection = peer.addTransceiver('audio', { direction: 'recvonly' });
  video.srcObject = new MediaStream([videoSection.receiver.track, audioSection.receiver.track]);

  peer.addEventListener('connectionstatechange', () => {
    if (peer !== pc) return; // an old session
    if (peer.connectionState === 'connected') {
      retryDelay = 1000;
      show(video.videoWidth ? 'Playing' : 'Connected, waiting for someone to publish');
    }
    if (peer.connectionState === 'failed') reconnect('Connection lost');
  });

  await peer.setLocalDescription(await peer.createOffer());
  await iceGatheringComplete(peer);

  const res = await fetch(whepUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/sdp', Authorization: `Bearer ${token}` },
    body: peer.localDescription.sdp,
  });
  if (res.status !== 201) throw new WhepError(res.status, await res.text());
  // Location is relative to the endpoint.
  const location = new URL(res.headers.get('Location'), whepUrl).href;
  if (peer !== pc) {
    // Stopped while the request was on its way: end the new session too.
    fetch(location, { method: 'DELETE', keepalive: true }).catch(() => {});
    return;
  }
  session = location;
  await peer.setRemoteDescription({ type: 'answer', sdp: await res.text() });
}
// purpleume:excerpt end

// Ends the session at once, so that billing for this viewer stops. Without
// it, the server ends the session about 25 seconds after the connection goes.
function stop() {
  clearTimeout(retryTimer);
  const ending = pc;
  const url = session;
  pc = null;
  session = null;
  video.srcObject = null;
  if (!url) return ending?.close();
  // Close the connection only after the DELETE has been answered: closing it
  // first can end the session before the DELETE arrives, which then gets 404.
  fetch(url, { method: 'DELETE', keepalive: true })
    .catch(() => {})
    .finally(() => ending?.close());
}

function reconnect(why) {
  stop();
  if (!watching) return;
  show(`${why}. Trying again in ${retryDelay / 1000} s...`);
  retryTimer = setTimeout(watch, retryDelay);
  retryDelay = Math.min(retryDelay * 2, 30000);
}

async function watch() {
  watching = true;
  $('watch').disabled = true;
  $('stop').hidden = false;
  show('Connecting...');
  try {
    await start();
  } catch (err) {
    if (!watching) return; // stopped meanwhile
    // 401 and 403 do not get better by trying again.
    if (err instanceof WhepError && (err.status === 401 || err.status === 403)) {
      reset();
      show(err.message);
      return;
    }
    reconnect(err.message);
  }
}

function reset() {
  watching = false;
  stop();
  $('watch').disabled = false;
  $('stop').hidden = true;
  $('unmute').hidden = true;
}

// The first picture: someone is publishing.
video.addEventListener('resize', () => {
  if (video.videoWidth) {
    show('Playing');
    $('unmute').hidden = !video.muted;
  }
});

$('watch').onclick = watch;
$('stop').onclick = () => { reset(); show('Not connected'); };
// Browsers play sound only after a click, so the video starts muted.
$('unmute').onclick = () => { video.muted = false; $('unmute').hidden = true; };
window.addEventListener('pagehide', stop);

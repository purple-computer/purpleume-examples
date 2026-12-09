// The patient's page: check the camera, microphone and network, check in,
// wait until the clinician admits you, then join. The token view refuses
// until the visit is admitted, so this page cannot enter early.
import { listRegions, measureRtt } from '@purpleume/rtc';
import { describe, joinVisit, post, tokenFrom } from './call.js';

const $ = (selector) => document.querySelector(selector);
const key = JSON.parse($('#patient-key').textContent);
const api = (path) => `/api/visit/${encodeURIComponent(key)}/${path}/`;
const show = (text) => { $('#status').textContent = text; };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let preview = null;

$('#test').addEventListener('click', async () => {
  $('#test').disabled = true;
  try {
    preview = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    $('#preview video').srcObject = preview;
    await $('#preview video').play().catch(() => {});
    $('#check-devices').textContent = 'Camera and microphone: working';
    $('#check-in').disabled = false;
  } catch (err) {
    $('#check-devices').textContent = `Camera and microphone: ${err.name}. Allow them for this site in the browser.`;
    $('#test').disabled = false;
    return;
  }
  // The round-trip time to the nearest purpleUMe region. Needs no token.
  try {
    const regions = (await listRegions()).filter((r) => r.status === 'available');
    let nearest = null;
    for (const region of regions) {
      const { rttMs } = await measureRtt({ pingUrl: region.pingUrl });
      if (!nearest || rttMs < nearest.rttMs) nearest = { name: region.name, rttMs };
    }
    $('#check-network').textContent = nearest
      ? `Network: ${Math.round(nearest.rttMs)} ms to the nearest region${nearest.rttMs > 300 ? ' (slow: video may stutter)' : ''}`
      : 'Network: could not be measured';
  } catch {
    $('#check-network').textContent = 'Network: could not be measured';
  }
});

$('#check-in').addEventListener('click', async () => {
  $('#check-in').disabled = true;
  const res = await post(api('check-in'));
  if (!res.ok) {
    show(res.status === 409 ? 'This visit has ended.' : `Check-in failed: HTTP ${res.status}`);
    return;
  }
  show('You are checked in. Please wait: the clinician will let you in.');
  await waitForAdmission();
});

async function waitForAdmission() {
  for (;;) {
    const res = await fetch(api('status'), { headers: { accept: 'application/json' } });
    const { status } = await res.json().catch(() => ({}));
    if (status === 'admitted') return join();
    if (status === 'finished') return show('This visit has ended.');
    await sleep(3000);
  }
}

async function join() {
  show('The clinician let you in. Connecting...');
  // The SDK opens the camera itself; close the preview first.
  preview?.getTracks().forEach((t) => t.stop());
  $('#check').hidden = true;
  try {
    await joinVisit(tokenFrom(api('token')), (text) => show(text));
    show('In the visit.');
  } catch (err) {
    show(`Could not join: ${describe(err)}`);
  }
}

$('#test').disabled = false; // the SDK has loaded

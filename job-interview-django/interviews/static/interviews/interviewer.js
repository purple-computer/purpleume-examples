// The interviewer's page: the call, panel chat with `to`, the scorecard saved
// as you type, Start recording and Remove.
import { Room } from '@purpleume/rtc';

import { call, clear, describe, REFRESH_ON, render } from './call.js';

const $ = (id) => document.getElementById(id);
const page = JSON.parse($('page').textContent);
const show = (text) => ($('status').textContent = text);
const PANEL_TOPIC = 'panel';
let room = null;

// The token view checks the session; it is asked again on reconnects.
const getToken = async () => (await call(`/api/interviews/${page.id}/token`, 'POST', {})).token;

const isInterviewer = (identity) => identity.startsWith('interviewer-');

/**
 * The identities a panel line goes to: the other interviewers, at most 16
 * (the limit of `to`). Never an empty list: a message without `to` would go
 * to everyone, the candidate included.
 */
function panelRecipients() {
  if (!room) return null;
  const to = [...room.remoteParticipants.keys()].filter((id) => isInterviewer(id) && id !== page.me).slice(0, 16);
  return to.length ? to : null;
}

function caption(p) {
  const label = document.createTextNode(`${p.name ?? p.identity} ${p.isLocal ? '(you)' : isInterviewer(p.identity) ? '(panel)' : '(candidate)'} `);
  if (p.isLocal) return [label];
  const button = document.createElement('button');
  button.className = 'remove';
  button.textContent = 'Remove';
  button.onclick = () =>
    call(`/api/interviews/${page.id}/remove`, 'POST', { identity: p.identity }).then(
      () => show(`Removed ${p.name ?? p.identity}`),
      (err) => show(err.message),
    );
  return [label, button];
}

function draw() {
  if (!room) return;
  $('rec-badge').hidden = !render(room, $('tiles'), $('audio'), caption);
  $('mute').textContent = room.localParticipant.getPublication('microphone')?.muted ? 'Unmute' : 'Mute';
  const to = panelRecipients();
  const canSend = room.messagesState === 'open' && Boolean(to);
  $('panel-text').disabled = !canSend;
  $('panel-send').disabled = !canSend;
  $('panel-text').placeholder = to ? 'To the panel' : 'No other interviewer here';
}

function addLine(who, text) {
  const li = document.createElement('li');
  const b = document.createElement('strong');
  b.textContent = who;
  li.append(b, ` ${text}`);
  $('panel-lines').append(li);
}

$('join').onclick = async () => {
  $('join').disabled = true;
  show('Connecting...');
  try {
    room = await Room.connect(await getToken(), { getToken, messages: true });
  } catch (err) {
    $('join').disabled = false;
    return show(describe(err));
  }
  window.room = room;
  for (const event of [...REFRESH_ON, 'messagesState']) room.on(event, draw);
  room.on('message', ({ topic, payload, from, participant }) => {
    // Panel lines come from other interviewers' pages, never from the server.
    if (topic !== PANEL_TOPIC || !from || !isInterviewer(from.identity)) return;
    addLine(participant?.name ?? from.identity, payload);
  });
  room.on('playbackBlocked', () => ($('sound').hidden = false));
  room.on('disconnected', ({ reason }) => {
    clear($('tiles'), $('audio'));
    room = null;
    for (const id of ['leave', 'mute', 'sound', 'rec-badge', 'panel']) $(id).hidden = true;
    $('join').disabled = false;
    $('join').hidden = false;
    show(`Left: ${reason}`);
  });
  $('join').hidden = true;
  $('leave').hidden = false;
  $('mute').hidden = false;
  $('panel').hidden = false;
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

$('panel-form').onsubmit = async (e) => {
  e.preventDefault();
  const line = $('panel-text').value.trim();
  const to = panelRecipients();
  // No other interviewer in the room: nothing is sent (without `to` the line would reach everyone).
  if (!line || !to) return;
  try {
    try {
      await room.sendMessage(line, { topic: PANEL_TOPIC, to });
    } catch (err) {
      // Right after messages open, the first send can still say not_connected: try once more.
      if (err?.code !== 'not_connected') throw err;
      await new Promise((r) => setTimeout(r, 1000));
      await room.sendMessage(line, { topic: PANEL_TOPIC, to });
    }
    addLine('You', line);
    $('panel-text').value = '';
    $('panel-error').textContent = '';
  } catch (err) {
    $('panel-error').textContent = describe(err);
  }
};

// ---- Recording: the consent and the recorder's state, every 3 seconds ----

async function loadStatus() {
  try {
    const s = await call(`/api/interviews/${page.id}`, 'GET');
    const state = s.recording.state;
    $('rec-state').textContent =
      `${s.consentAt ? 'The candidate agreed to be recorded.' : 'The candidate has not agreed to be recorded.'} State: ${state}` +
      (s.recording.files.length ? ` (${s.recording.files.length} files)` : '');
    if ($('record')) $('record').disabled = !s.consentAt || state === 'starting' || state === 'recording';
  } catch {
    // Signed out, or the server restarted: the next round tries again.
  }
}
if ($('record')) {
  $('record').onclick = () =>
    call(`/api/interviews/${page.id}/record`).then(
      () => (($('rec-error').textContent = ''), void loadStatus()),
      (err) => ($('rec-error').textContent = err.message),
    );
}
void loadStatus();
setInterval(loadStatus, 3000);

// ---- The scorecard, saved 0.7 seconds after the last change ----

const card = page.card ?? { scores: {}, notes: '' };
for (const select of document.querySelectorAll('#scorecard select')) select.value = card.scores[select.dataset.criterion] ?? '';
$('notes').value = card.notes;
$('saved').textContent = page.card ? 'Saved' : '';
let timer;
function changed() {
  const scores = {};
  for (const select of document.querySelectorAll('#scorecard select')) if (select.value) scores[select.dataset.criterion] = Number(select.value);
  $('saved').textContent = 'Saving...';
  clearTimeout(timer);
  timer = setTimeout(() => {
    call(`/api/interviews/${page.id}/scorecard`, 'PUT', { scores, notes: $('notes').value }).then(
      () => ($('saved').textContent = 'Saved'),
      (err) => ($('saved').textContent = `Not saved: ${err.message}`),
    );
  }, 700);
}
document.querySelectorAll('#scorecard select').forEach((s) => s.addEventListener('change', changed));
$('notes').addEventListener('input', changed);

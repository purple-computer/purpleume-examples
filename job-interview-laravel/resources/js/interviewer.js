// The interviewer's page: the call, panel chat with `to`, Remove, the
// recording and the scorecard saved as you type.
import { api, describe, joinCall, recorderIn } from './call.js';
import { isInterviewer, PANEL_TOPIC, panelRecipients } from './panel.js';

const $ = (id) => document.getElementById(id);
const id = location.pathname.split('/')[2];
let room = null;
let me = null;

// The token route checks the session cookie; the SDK calls it again on reconnects.
const getToken = async () => (await api(`/api/interviews/${id}/token`, 'POST', {})).token;

// ---- The call --------------------------------------------------------------

function caption(el, p) {
  el.textContent = `${p.name ?? p.identity} ${p.isLocal ? '(you)' : isInterviewer(p.identity) ? '(panel)' : '(candidate)'} `;
  if (p.isLocal) return;
  const remove = Object.assign(document.createElement('button'), { className: 'remove', textContent: 'Remove' });
  remove.onclick = () =>
    api(`/api/interviews/${id}/remove`, 'POST', { identity: p.identity }).then(
      () => ($('note').textContent = `Removed ${p.name ?? p.identity}`),
      (err) => ($('note').textContent = err.message),
    );
  el.append(remove);
}

function changed(r) {
  $('rec-badge').hidden = !recorderIn(r);
  const to = panelRecipients([...r.remoteParticipants.keys()], me.id);
  const canSend = r.localParticipant.permissions.canSendMessages && to !== null;
  $('panel-text').disabled = !canSend;
  $('panel-send').disabled = !canSend;
  $('panel-text').placeholder = to ? 'To the panel' : 'No other interviewer here';
}

$('join').onclick = async () => {
  $('join').disabled = true;
  $('status').textContent = 'Connecting...';
  try {
    room = await joinCall({
      getToken,
      messages: true,
      tiles: $('tiles'),
      caption,
      onChange: changed,
      onEnd: (reason, err) => {
        room = null;
        $('call').hidden = true;
        $('panel').hidden = true;
        $('before').hidden = false;
        $('join').disabled = false;
        $('status').textContent = reason === 'kicked' ? 'You were removed from the interview.' : err ? describe(err) : `Left: ${reason}`;
      },
    });
  } catch (err) {
    $('join').disabled = false;
    $('status').textContent = describe(err);
    return;
  }
  room.on('message', ({ payload, topic, from }) => {
    if (topic === PANEL_TOPIC && from) addLine(room.remoteParticipants.get(from.identity)?.name ?? from.identity, payload);
  });
  $('before').hidden = true;
  $('call').hidden = false;
  $('panel').hidden = false;
  changed(room);
};
$('leave').onclick = () => void room?.disconnect();
$('mute').onclick = async () => {
  const mic = room?.localParticipant.getPublication('microphone');
  if (!mic) return;
  await room.localParticipant.setMuted('microphone', !mic.muted);
  $('mute').textContent = mic.muted ? 'Unmute' : 'Mute';
};

// ---- Panel chat ------------------------------------------------------------

function addLine(who, text) {
  const li = document.createElement('li');
  const strong = document.createElement('strong');
  strong.textContent = who;
  li.append(strong, ` ${text}`);
  $('panel-lines').append(li);
}

/** Sends with `to`; the first send may come before the channel is ready, so it is tried again. */
async function sendPanel(text, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await room.sendMessage(text, { topic: PANEL_TOPIC, to });
    } catch (err) {
      if (err?.code !== 'not_connected' || attempt >= 5) throw err;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

$('panel-form').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('panel-text').value.trim();
  // Never without `to`: a line without it would reach everyone, the candidate included.
  const to = room && panelRecipients([...room.remoteParticipants.keys()], me.id);
  if (!text || !to) return;
  try {
    await sendPanel(text, to);
    addLine('You', text);
    $('panel-text').value = '';
    $('panel-error').textContent = '';
  } catch (err) {
    $('panel-error').textContent = describe(err);
  }
};

// ---- Recording -------------------------------------------------------------

function showStatus(s) {
  const state = s.recording.state;
  $('rec-state').textContent =
    `${s.consentAt ? 'The candidate agreed to be recorded.' : 'The candidate has not agreed to be recorded.'} State: ${state}` +
    (s.recording.files.length ? ` (${s.recording.files.length} files)` : '');
  $('record').hidden = !s.recorderReady;
  $('rec-missing').hidden = s.recorderReady;
  $('record').disabled = !s.consentAt || state === 'starting' || state === 'recording';
}
$('record').onclick = () =>
  api(`/api/interviews/${id}/record`, 'POST').then(
    () => ($('rec-error').textContent = ''),
    (err) => ($('rec-error').textContent = err.message),
  );

// ---- Scorecard -------------------------------------------------------------

let card = { scores: {}, notes: '' };
let timer;
function changedCard() {
  $('saved').textContent = 'Saving...';
  clearTimeout(timer);
  // Saved a moment after the last change.
  timer = setTimeout(() => {
    api(`/api/interviews/${id}/scorecard`, 'PUT', card).then(
      () => ($('saved').textContent = 'Saved'),
      (err) => ($('saved').textContent = `Not saved: ${err.message}`),
    );
  }, 700);
}

function drawScorecard(criteria) {
  $('criteria').replaceChildren(
    ...criteria.map((c) => {
      const label = document.createElement('label');
      const select = document.createElement('select');
      select.dataset.criterion = c;
      for (const v of ['', 1, 2, 3, 4, 5]) select.add(new Option(v === '' ? '-' : String(v), String(v)));
      select.value = String(card.scores[c] ?? '');
      select.onchange = () => {
        if (select.value) card.scores[c] = Number(select.value);
        else delete card.scores[c];
        changedCard();
      };
      label.append(c, select);
      return label;
    }),
  );
  $('notes').value = card.notes;
  $('notes').oninput = () => {
    card.notes = $('notes').value;
    changedCard();
  };
}

// ---- Start -----------------------------------------------------------------

const first = await api(`/api/interviews/${id}`).catch((err) => {
  document.querySelector('main').textContent = err.message;
  throw err;
});
me = first.me;
document.title = $('title').textContent = `${first.candidateName}: ${first.position}`;
$('summary-link').href = `/interview/${id}/summary`;
if (first.card) {
  card = { scores: first.card.scores, notes: first.card.notes };
  $('saved').textContent = 'Saved';
}
drawScorecard(first.criteria);
showStatus(first);
setInterval(() => api(`/api/interviews/${id}`).then(showStatus, () => {}), 3000);

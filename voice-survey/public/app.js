import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let session; // { room, identity, agent, voice, token, seat }
let muted = false;
let ready; // the timer that repeats survey.ready until the agent speaks

async function post(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

// The seat gets a fresh token for the same respondent when the SDK reconnects.
const getToken = async () => (await post('/api/token', { seat: session.seat })).token;

// Only the agent's messages count: anyone with the message grant could send these topics.
function onMessage({ payload, topic, from }) {
  if (from?.identity !== session.agent) return;
  clearInterval(ready);
  let body;
  try { body = JSON.parse(payload); } catch { return; }
  if (topic === 'transcript' && typeof body.text === 'string') {
    $('question').textContent = body.text; // as text, never as HTML
  } else if (topic === 'survey.question') {
    $('progress').textContent = `Question ${body.index} of ${body.total}`;
    $('answer').hidden = true;
    $('reply').placeholder = body.choices?.length ? body.choices.join(', ') : '';
    $('reply').focus();
  } else if (topic === 'survey.answer') {
    $('answer-text').textContent = body.shown;
    $('answer').hidden = body.skipped;
    const item = document.querySelector(`[data-question="${CSS.escape(body.id)}"]`) ?? document.createElement('li');
    item.dataset.question = body.id;
    item.textContent = `${body.id}: ${body.shown}`;
    $('answers').append(item);
  } else if (topic === 'survey.done') {
    $('answer').hidden = true;
    $('reply-form').hidden = true;
    show('Done. Your answers are saved.');
  }
}

const toAgent = (topic, payload) => room?.sendMessage(payload, { topic, to: [session.agent] })
  .catch((err) => show(`Not sent: ${err.code ?? err.message}`));

$('start').onclick = async () => {
  $('start').disabled = true;
  try {
    show('Starting...');
    session = await post('/api/start', {});
    room = await Room.connect(session.token, { getToken, messages: true });
    room.on('message', onMessage);
    // The agent's voice: an audio element, nothing to see.
    room.on('trackSubscribed', ({ track }) => { const el = track.attach(); el.hidden = true; document.body.append(el); });
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantLeft', ({ participant }) => {
      if (participant.identity === session.agent) show('The survey agent left.');
    });
    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show('Connected'));
    room.on('disconnected', ({ reason }) => { clearInterval(ready); show(`Left the survey (${reason}).`); $('survey').hidden = true; });
    // Messages open a few seconds after joining, for the agent too: say "ready"
    // until its first message arrives, so no question is lost.
    const sayReady = () => { if (room?.messagesState === 'open') room.sendMessage('{}', { topic: 'survey.ready', to: [session.agent] }).catch(() => {}); };
    ready = setInterval(sayReady, 1500);
    if (session.voice) {
      await room.localParticipant.publishMicrophone();
      $('mute').hidden = false;
    }
    $('start').hidden = true;
    $('consent').hidden = true;
    $('survey').hidden = false;
    show(session.voice ? 'Answer out loud or type.' : 'Type your answers.');
  } catch (err) {
    await room?.disconnect();
    $('start').disabled = false;
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

$('reply-form').onsubmit = (event) => {
  event.preventDefault();
  const text = $('reply').value.trim();
  if (!text) return;
  toAgent('survey.reply', text);
  $('reply').value = '';
};
$('ok').onclick = () => { toAgent('survey.ok', '{}'); $('answer').hidden = true; };
$('redo').onclick = () => { toAgent('survey.redo', '{}'); $('answer').hidden = true; };
$('mute').onclick = async () => {
  muted = !muted;
  await room.localParticipant.setMuted('microphone', muted);
  $('mute').textContent = muted ? 'Unmute microphone' : 'Mute microphone';
};
$('leave').onclick = () => room.disconnect();

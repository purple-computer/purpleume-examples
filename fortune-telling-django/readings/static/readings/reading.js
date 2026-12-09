// The reading page, for the client and the reader. It asks the server about
// the reading every two seconds: the minutes come from purpleUMe's webhooks,
// and the server alone decides when the reading ends and what it costs.
import { Room, PurpleumeError } from '@purpleume/rtc';
import { post } from './api.js';

const $ = (id) => document.getElementById(id);
const { id, role, peer } = $('reading').dataset;
const base = `/api/readings/${id}/`;

let status = null; // the server's view of the reading
let polledAt = 0; // when it arrived
let room = null;
let joining = false;

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const money = (cents, currency) =>
  new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(['jpy', 'krw', 'vnd'].includes(currency) ? cents : cents / 100);

const ENDED = {
  balance: role === 'client' ? 'The reading ended: your balance is used up.' : 'The reading ended: the client\'s balance is used up.',
  empty: 'The reading ended: the room was empty.',
  no_show: 'The reading ended: nobody joined.',
  overtime: 'The reading ended: it was open for too long.',
  ended_by_client: role === 'client' ? 'You ended the reading.' : `${peer} ended the reading.`,
  ended_by_reader: role === 'reader' ? 'You ended the reading.' : `${peer} ended the reading.`,
};

function render() {
  if (!status) return;
  const s = status;
  if (s.state === 'open') {
    // Between two answers, count on while both are in the room.
    const extra = room && room.remoteParticipants.size ? Math.floor((Date.now() - polledAt) / 1000) : 0;
    const together = Math.min(s.secondsTogether + extra, s.maxMinutes * 60);
    $('clock').textContent = `${clock(together)} / ${clock(s.maxMinutes * 60)}`;
    $('status').textContent =
      `${money(s.rateCents, s.currency)} a minute, up to ${s.maxMinutes} minute${s.maxMinutes === 1 ? '' : 's'}. ` +
      `The first 30 seconds are free. Time left: ${clock(Math.max(0, s.maxMinutes * 60 - together))}.`;
    $('join').disabled = !!room || joining;
    return;
  }
  $('join').disabled = true;
  const why = ENDED[s.endReason] ?? 'The reading has ended.';
  if (s.state === 'ended') {
    $('status').textContent = `${why} Counting the minutes...`;
  } else {
    const charged = s.chargedMinutes
      ? `${s.chargedMinutes} minute${s.chargedMinutes === 1 ? '' : 's'}, ${money(s.chargedCents, s.currency)}`
      : 'nothing';
    $('status').textContent = `${why} Charged: ${charged}.` + (role === 'client' ? ` Your balance: ${money(s.balanceCents, s.currency)}.` : '');
  }
  if (room) leave('');
}

async function poll() {
  for (;;) {
    const res = await fetch(base, { cache: 'no-store', credentials: 'same-origin' }).catch(() => null);
    if (res?.status === 401 || res?.status === 404) return location.assign('/');
    if (res?.ok) {
      status = await res.json();
      polledAt = Date.now();
      render();
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}
setInterval(render, 1000);

async function leave(note) {
  const r = room;
  room = null;
  for (const b of ['mute', 'camera', 'end', 'sound']) $(b).hidden = true;
  $('call-status').textContent = note;
  await r?.disconnect();
  render();
}

async function join() {
  joining = true;
  render();
  // The server mints the token for this reading's room and the signed-in
  // user. getToken lets the SDK fetch a new one when it reconnects.
  const getToken = async () => {
    const res = await post(`${base}token/`);
    if (!res.ok) throw new Error(res.data.error ?? `token: HTTP ${res.status}`);
    return res.data.token;
  };
  try {
    $('call-status').textContent = 'Connecting...';
    const r = await Room.connect(await getToken(), { getToken });
    room = r;
    for (const b of ['mute', 'camera', 'end']) $(b).hidden = false;
    $('call-status').textContent = r.remoteParticipants.size ? '' : `Waiting for ${peer}...`;
    r.on('participantJoined', () => { $('call-status').textContent = ''; });
    r.on('participantLeft', ({ reason }) => {
      if (reason !== 'replaced') $('call-status').textContent = `${peer} left the room.`;
    });
    r.on('trackSubscribed', ({ track }) => track.attach(track.kind === 'video' ? $('remote-video') : $('remote-audio')));
    r.on('disconnected', ({ reason }) => {
      if (reason === 'client_initiated') return;
      // kicked: the server took this client out (the balance is used up);
      // room_closed: the reading ended.
      leave(reason === 'kicked' ? 'You were removed from the reading.' : '');
    });
    // Moderation blurs or blacks out flagged video by itself; the page says why.
    r.on('moderation', ({ participant, state }) => {
      const mine = participant.identity === r.localParticipant.identity;
      if (state === 'flagged' || state === 'clear') $(mine ? 'local-hidden' : 'remote-hidden').hidden = state !== 'flagged';
      // The account's moderation is paused (the Free plan's monthly limit, or a sign-up under review).
      if (state === 'paused' || state === 'resumed') $('paused').hidden = state !== 'paused';
    });
    r.on('playbackBlocked', () => { $('sound').hidden = false; });
    const camera = await r.localParticipant.publishCamera();
    camera.track.attach($('local-video'));
    await r.localParticipant.publishMicrophone();
  } catch (err) {
    await leave(`Could not join: ${err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message}`);
  } finally {
    joining = false;
    render();
  }
}

$('join').onclick = join;
$('end').onclick = async () => {
  if (!confirm('End the reading now?')) return;
  await post(`${base}end/`);
  await leave('');
};
$('mute').onclick = async () => {
  const muted = $('mute').textContent === 'Mute';
  await room?.localParticipant.setMuted('microphone', muted);
  $('mute').textContent = muted ? 'Unmute' : 'Mute';
};
$('camera').onclick = async () => {
  const off = $('camera').textContent === 'Camera off';
  await room?.localParticipant.setMuted('camera', off);
  $('camera').textContent = off ? 'Camera on' : 'Camera off';
};
$('sound').onclick = async () => {
  await room?.resumePlayback();
  $('sound').hidden = room ? room.playbackBlockedElements.length === 0 : true;
};

poll();

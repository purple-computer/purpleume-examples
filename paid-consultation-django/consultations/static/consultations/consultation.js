// The consultation page for either side: the booking's status, a countdown,
// and the call. Everything it may do comes from the server; the page only
// shows the times the server sent.
import { PurpleumeError, Room } from '@purpleume/rtc';

import { $, formatTime, send } from './common.js';

const { booking: bookingId, role } = $('consultation').dataset;
const base = `/api/bookings/${bookingId}`;

// The room object changes in place. These are the events after which the page
// has something new to show.
const REFRESH_ON = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'trackModerationStatus',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
];

const SPENDING_LIMIT_NOTE = {
  consultant: 'The call is not available: your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then join again.',
  client: 'The call is not available right now: this site reached its monthly spending limit. Please contact the consultant.',
};

let view = null;
let room = null;
let joining = false;
let note = '';
// The server's clock minus this computer's, so that the countdown is right
// even when this computer's clock is not.
let skew = 0;
let timer = null;

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
function spendingLimit(err) {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

/** The account's moderation is paused (the Free plan's monthly limit, or a sign-up under review). */
function moderationPaused(r) {
  return [r.localParticipant, ...r.remoteParticipants.values()].some((p) => p.getPublication('camera')?.moderation === 'paused');
}

function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min ${sec} s`;
  return `${sec} s`;
}

function statusText(v, now) {
  if (v.status === 'pending') return 'Waiting for Stripe to confirm the payment...';
  if (v.status === 'expired') return 'The payment was not completed in time, so the slot was released.';
  if (now >= v.end) return 'Paid. The consultation has ended.';
  if (now >= v.start) return `Paid. In progress, ${duration(v.end - now)} left.`;
  if (now >= v.joinFrom) return `Paid. Starts in ${duration(v.start - now)}. You can join now.`;
  return `Paid. Starts in ${duration(v.start - now)}. You can join ${Math.round((v.start - v.joinFrom) / 60_000)} minutes before the start.`;
}

function tokenError(code, status) {
  if (code === 'too_early') return 'It is too early to join.';
  if (code === 'ended') return 'The consultation has ended.';
  if (code === 'not_paid') return 'The booking is not paid.';
  return code ?? `The server answered ${status}.`;
}

async function getToken() {
  const res = await send('POST', `${base}/token?as=${role}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(tokenError(data.error, res.status));
  return data.token;
}

// Asked often while the payment is pending (the webhook may arrive any
// second), and every 20 seconds after that. Each request also lets the
// server close rooms whose time is over.
async function load() {
  const res = await fetch(`${base}?as=${role}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status !== 429 && !view) {
      $('loading').hidden = true;
      $('error').hidden = false;
      $('error').textContent = data.error === 'no such booking' ? 'This booking does not exist, or it was made in another browser.' : (data.error ?? `The server answered ${res.status}.`);
    }
  } else {
    skew = data.now - Date.now();
    view = data;
    draw();
  }
  clearTimeout(timer);
  timer = setTimeout(() => void load(), view?.status === 'pending' ? 3000 : 20_000);
}

function attach(el, track) {
  if (el.track === track) return;
  el.track?.detach(el);
  // attach() is what lets the SDK blur or black out flagged video.
  if (track) track.attach(el);
  el.track = track;
  el.hidden = !track;
}

function drawTile(key, participant, label) {
  let fig = $('stage').querySelector(`figure[data-key="${key}"]`);
  if (!fig) {
    fig = document.createElement('figure');
    fig.dataset.key = key;
    fig.innerHTML = '<video playsinline muted autoplay></video><div class="no-video"></div><audio></audio><figcaption></figcaption>';
    $('stage').append(fig);
  }
  const camera = participant?.getPublication('camera');
  const microphone = participant?.getPublication('microphone');
  const video = camera?.track && !camera.muted ? camera.track : undefined;
  attach(fig.querySelector('video'), video);
  fig.querySelector('.no-video').hidden = Boolean(video);
  // You do not hear yourself.
  attach(fig.querySelector('audio'), participant && !participant.isLocal ? microphone?.track : undefined);
  fig.dataset.moderation = camera?.moderation ?? 'none';
  // purpleUMe blurs or blacks out flagged video by itself. These are only the words next to it.
  const flagged = camera?.moderation === 'flagged' ? (participant.isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation') : '';
  fig.querySelector('figcaption').textContent = label + flagged;
}

function clearStage() {
  for (const el of $('stage').querySelectorAll('video, audio')) el.track?.detach(el);
  $('stage').replaceChildren();
}

function draw() {
  if (!view) return;
  const now = Date.now() + skew;
  // At the end the page leaves by itself. The server closes the room as well,
  // for anyone whose page does not.
  if (room && now >= view.end) {
    void leave();
    note = 'The consultation has ended.';
  }
  $('loading').hidden = true;
  $('error').hidden = true;
  $('details').hidden = false;
  $('when').textContent = `${formatTime(view.start)} to ${new Date(view.end).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  if ($('client')) $('client').textContent = view.clientName;
  $('status').textContent = statusText(view, now);
  $('status').dataset.status = view.status;
  $('back-to-payment').hidden = !(view.status === 'pending' && view.checkoutUrl);
  if (view.checkoutUrl) $('checkout-link').href = view.checkoutUrl;
  $('note').textContent = note;
  $('note').hidden = !note;

  const open = view.status === 'paid' && now >= view.joinFrom && now < view.end - 60_000;
  $('join').hidden = !(view.status === 'paid' && !room && now < view.end);
  $('join').disabled = !open || joining;
  $('join').textContent = joining ? 'Joining...' : 'Join the consultation';

  $('call').hidden = !room;
  if (!room) return;
  const peer = [...room.remoteParticipants.values()][0];
  const other = role === 'consultant' ? view.clientName : 'Consultant';
  $('sound').hidden = room.playbackBlockedElements.length === 0;
  $('call-state').textContent = room.state === 'reconnecting' ? 'Reconnecting...' : peer ? 'Connected.' : `Waiting for ${other} to join...`;
  $('paused').hidden = !moderationPaused(room);
  drawTile('peer', peer, other);
  drawTile('me', room.localParticipant, 'You');
}

async function join() {
  joining = true;
  note = '';
  draw();
  try {
    const r = await Room.connect(await getToken(), { getToken });
    room = r;
    window.room = r; // for the browser console
    for (const event of REFRESH_ON) r.on(event, draw);
    r.on('disconnected', ({ reason, error }) => {
      if (room !== r) return;
      room = null;
      clearStage();
      if (spendingLimit(error)) note = SPENDING_LIMIT_NOTE[role];
      else if (reason === 'room_closed') note = 'The consultation has ended.';
      else if (reason !== 'client_initiated') note = `The call ended: ${reason}.`;
      draw();
    });
    draw();
    await r.localParticipant.publishCamera();
    await r.localParticipant.publishMicrophone();
  } catch (err) {
    if (spendingLimit(err)) note = SPENDING_LIMIT_NOTE[role];
    else note = err instanceof PurpleumeError ? `${err.code}: ${err.message}` : (err?.message ?? String(err));
  } finally {
    joining = false;
    draw();
  }
}

async function leave() {
  const r = room;
  room = null;
  clearStage();
  // disconnect() tells the server at once, so the other person sees us leave.
  if (r) await r.disconnect();
  draw();
}

$('join').onclick = () => void join();
$('leave').onclick = () => void leave();
// Some browsers do not play sound until the user clicks something.
$('sound').onclick = () => void room?.resumePlayback().then(draw);
// Leaving the page leaves the call and turns the camera off.
addEventListener('pagehide', () => void room?.disconnect());
// Ticks every second for the countdown.
setInterval(draw, 1000);
void load();

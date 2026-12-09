// The consultation page for either side: the booking's status, a countdown,
// and the call. Everything it may do comes from the server; the page only
// shows the times the server sent.
import { PurpleumeError, Room } from '@purpleume/rtc';
import { duration, formatTime } from './format.js';

const $ = (id) => document.getElementById(id);
const id = location.pathname.split('/').pop();
const role = $('page').dataset.role;
const other = () => (role === 'consultant' ? view?.clientName : 'Consultant');
let view = null;
let room = null;
let joining = false;
// The server's clock minus this computer's, so that the countdown is right
// even when this computer's clock is not.
let skew = 0;
const now = () => Date.now() + skew;

const SPENDING_LIMIT_NOTE = {
    consultant: 'The call is not available: your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then join again.',
    client: 'The call is not available right now: this site reached its monthly spending limit. Please contact the consultant.',
};
/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
const spendingLimit = (err) => err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
const note = (text) => void ($('note').textContent = text);

async function load() {
    const res = await fetch(`/api/bookings/${id}?as=${role}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
        if (res.status !== 429 && !view) {
            $('error').textContent = body.error === 'no such booking' ? 'This booking does not exist, or it was made in another browser.' : (body.error ?? body.message ?? `The server answered ${res.status}.`);
        }
        return;
    }
    skew = body.now - Date.now();
    view = body;
    render();
}

// With getToken, the SDK fetches a new token itself when it reconnects.
async function getToken() {
    const res = await fetch(`/api/bookings/${id}/token?as=${role}`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (res.ok) return body.token;
    const why = { too_early: 'It is too early to join.', ended: 'The consultation has ended.', not_paid: 'The booking is not paid.' };
    throw new Error(why[body.error] ?? body.error ?? body.message ?? `The server answered ${res.status}.`);
}

async function join() {
    joining = true;
    note('');
    render();
    try {
        const r = await Room.connect(await getToken(), { getToken });
        room = r;
        for (const event of ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'moderation', 'trackModerationStatus', 'reconnecting', 'reconnected']) {
            r.on(event, render);
        }
        r.on('playbackBlocked', () => void ($('sound').hidden = false));
        r.on('disconnected', ({ reason, error }) => {
            if (room !== r) return;
            room = null;
            if (spendingLimit(error)) note(SPENDING_LIMIT_NOTE[role]);
            else if (reason === 'room_closed') note('The consultation has ended.');
            else if (reason !== 'client_initiated') note(`The call ended: ${reason}.`);
            render();
        });
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
    } catch (err) {
        note(spendingLimit(err) ? SPENDING_LIMIT_NOTE[role] : err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err?.message ?? err));
    } finally {
        joining = false;
        render();
    }
}

async function leave() {
    const r = room;
    room = null;
    // disconnect() tells the server at once, so the other person sees us leave.
    if (r) await r.disconnect();
    render();
}

const elements = new WeakMap(); // track -> its <video> or <audio>
function media(track) {
    if (!elements.has(track)) {
        const el = track.attach();
        if (track.kind === 'video') el.muted = true;
        elements.set(track, el);
    }
    return elements.get(track);
}

function tile(figure, participant, label) {
    const camera = participant?.getPublication('camera');
    const mic = participant?.getPublication('microphone');
    const children = [camera?.track && !camera.muted ? media(camera.track) : Object.assign(document.createElement('div'), { className: 'no-video' })];
    // You do not hear yourself.
    if (participant && !participant.isLocal && mic?.track) children.push(media(mic.track));
    // purpleUMe blurs or blacks out flagged video by itself; these are only the words.
    const flagged = camera?.moderation === 'flagged' ? (participant.isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation') : '';
    children.push(Object.assign(document.createElement('figcaption'), { textContent: label + flagged }));
    figure.dataset.moderation = camera?.moderation ?? 'none';
    figure.replaceChildren(...children);
}

function statusText(t) {
    if (view.status === 'pending') return 'Waiting for Stripe to confirm the payment...';
    if (view.status === 'expired') return 'The payment was not completed in time, so the slot was released.';
    if (t >= view.end) return 'Paid. The consultation has ended.';
    if (t >= view.start) return `Paid. In progress, ${duration(view.end - t)} left.`;
    if (t >= view.joinFrom) return `Paid. Starts in ${duration(view.start - t)}. You can join now.`;
    return `Paid. Starts in ${duration(view.start - t)}. You can join ${Math.round((view.start - view.joinFrom) / 60_000)} minutes before the start.`;
}

function render() {
    if (!view) return;
    const t = now();
    // At the end the page leaves by itself. The server closes the room as well,
    // for anyone whose page does not.
    if (room && t >= view.end) {
        void leave();
        note('The consultation has ended.');
    }
    $('booking').hidden = false;
    $('when').textContent = `${formatTime(view.start)} to ${new Date(view.end).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    for (const el of document.querySelectorAll('.consultant-only')) el.hidden = role !== 'consultant';
    $('client').textContent = view.clientName;
    $('status').textContent = statusText(t);
    $('status').dataset.status = view.status;
    $('checkout').hidden = !(view.status === 'pending' && view.checkoutUrl);
    if (view.checkoutUrl) $('checkout-link').href = view.checkoutUrl;

    const open = view.status === 'paid' && t >= view.joinFrom && t < view.end - 60_000;
    $('join').hidden = !(view.status === 'paid' && !room && t < view.end);
    $('join').disabled = !open || joining;
    $('join').textContent = joining ? 'Joining...' : 'Join the consultation';

    $('call').hidden = !room;
    if (!room) return;
    const peer = [...room.remoteParticipants.values()][0];
    $('call-status').textContent = room.state === 'reconnecting' ? 'Reconnecting...' : peer ? 'Connected.' : `Waiting for ${other()} to join...`;
    // Moderation is paused for the account (the Free plan's monthly limit, or a sign-up under review).
    $('paused').hidden = ![room.localParticipant, peer].some((p) => p?.getPublication('camera')?.moderation === 'paused');
    tile($('peer'), peer, other());
    tile($('self'), room.localParticipant, 'You');
}

$('join').onclick = () => void join();
$('leave').onclick = () => void leave();
$('sound').onclick = async () => {
    await room?.resumePlayback();
    $('sound').hidden = true;
};
// Leaving the page leaves the call and turns the camera off.
window.addEventListener('pagehide', () => void room?.disconnect());

// Asked often while the payment is pending (the webhook may arrive any
// second), and every 20 seconds after that.
async function poll() {
    await load();
    setTimeout(poll, view?.status === 'pending' ? 3000 : 20_000);
}
void poll();
// The countdown ticks every second.
setInterval(() => { if (view) $('status').textContent = statusText(now()); if (room && now() >= view.end) render(); }, 1000);

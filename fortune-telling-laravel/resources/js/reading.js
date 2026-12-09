// The reading page for either side: the status, the minutes so far and the
// call, with @purpleume/rtc. The minutes come from the server, which counts
// them from purpleUMe's webhooks; the page only shows them.
import { PurpleumeError, Room } from '@purpleume/rtc';

import { api, money } from './money.js';

const $ = (s) => document.querySelector(s);
const readingId = document.body.dataset.reading;
/** @type {'reader' | 'client'} */
const role = document.body.dataset.role;
const base = `/api/readings/${readingId}`;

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
    reader: 'The call is not available: your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then join again.',
    client: 'The call is not available right now: this site reached its monthly spending limit. Please contact the reader.',
};

let view = null;
let note = '';
let joining = false;
/** @type {Room | null} */
let room = null;
let timer = null;

const tiles = { peer: tile($('#peer')), you: tile($('#you')) };

// With getToken, the SDK can fetch a new token when it has to reconnect. The
// server answers only for a reading that is paid for and has not ended.
async function getToken() {
    const { res, body } = await api(`${base}/token?as=${role}`, { method: 'POST' });
    if (!res.ok) throw new Error(tokenError(body.error, res.status));
    return body.token;
}

async function join() {
    joining = true;
    note = '';
    render();
    try {
        const r = await Room.connect(await getToken(), { getToken });
        room = r;
        for (const event of REFRESH_ON) r.on(event, render);
        r.on('disconnected', ({ reason, error }) => {
            room = null;
            if (spendingLimit(error)) note = SPENDING_LIMIT_NOTE[role];
            else if (reason === 'room_closed') note = 'The reading has ended.';
            else if (reason !== 'client_initiated') note = `The call ended: ${reason}.`;
            render();
            void load();
        });
        render();
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
    } catch (err) {
        if (spendingLimit(err)) note = SPENDING_LIMIT_NOTE[role];
        else note = err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err instanceof Error ? err.message : err);
    } finally {
        joining = false;
        render();
    }
}

async function leave() {
    const r = room;
    room = null;
    render();
    // disconnect() tells the server at once, so the other person sees us leave.
    if (r) await r.disconnect();
}

async function end() {
    await leave();
    await api(`${base}/end?as=${role}`, { method: 'POST' });
    void load();
}

// Every 3 seconds while waiting for Stripe, every 5 during the reading,
// every 15 after it. Each request also lets the server end readings whose
// minutes are used up and charge ended ones.
async function load() {
    try {
        const { res, body } = await api(`${base}?as=${role}`);
        if (res.ok) {
            view = body;
            showError('');
        } else if (res.status !== 429) {
            showError(body.error === 'no such reading' ? 'This reading does not exist, or it was started in another browser.' : (body.error ?? `The server answered ${res.status}.`));
        }
        // When the server says the reading has ended (its minutes are used up,
        // or the other side ended it), the page leaves the call by itself. The
        // server closes the room as well, for anyone whose page does not.
        if (room && view?.ended) await leave();
    } catch {
        // A network error: the next round tries again.
    }
    render();
    clearTimeout(timer);
    const pace = !view || view.status === 'pending' ? 3000 : view.ended && view.billedMinutes !== null ? 15_000 : 5000;
    timer = setTimeout(() => void load(), pace);
}

function showError(text) {
    $('#error').textContent = text;
    $('#error').hidden = !text;
}

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
function spendingLimit(err) {
    return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

/**
 * The account's moderation is paused (the Free plan's monthly limit, or a
 * sign-up under review): no video is analysed until it resumes. See the README.
 */
function moderationPaused(r) {
    const people = [r.localParticipant, ...r.remoteParticipants.values()];
    return people.some((p) => p.getPublication('camera')?.moderation === 'paused');
}

function statusText(v) {
    if (v.status === 'pending') return 'Waiting for Stripe to confirm the hold on the card...';
    if (v.status === 'expired') return 'The payment was not completed in time.';
    if (v.status === 'charged') return `Ended. ${v.billedMinutes} ${v.billedMinutes === 1 ? 'minute' : 'minutes'} charged: ${money(v.amount ?? 0, v.currency)}.`;
    if (v.status === 'released') return 'Ended. Nothing was charged, and the hold on the card was released.';
    if (v.ended) return 'Ended. The charge is being worked out...';
    if (v.inRoom.length === 2) return 'In progress.';
    return 'Paid by hold. Join when you are ready; minutes count only while you are both in the call.';
}

function tokenError(code, status) {
    if (code === 'ended') return 'The reading has ended.';
    if (code === 'not_authorized') return 'The payment is not confirmed yet.';
    return code ?? `The server answered ${status}.`;
}

function clock(seconds) {
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

// Drawing ---------------------------------------------------------------

function render() {
    $('#loading').hidden = Boolean(view) || !$('#error').hidden;
    $('#booking').hidden = !view;
    $('#note').textContent = note;
    $('#note').hidden = !note;
    for (const el of document.querySelectorAll('[data-for="reader"]')) el.hidden = role !== 'reader';
    if (!view) return;

    const paid = view.status !== 'pending' && view.status !== 'expired';
    const other = role === 'reader' ? view.clientName : 'The reader';
    const left = Math.max(0, view.maxMinutes * 60 - view.togetherSeconds);
    $('#client-name').textContent = view.clientName;
    $('#price').textContent = `${money(view.pricePerMinute, view.currency)} a minute, up to ${view.maxMinutes} minutes (${money(view.pricePerMinute * view.maxMinutes, view.currency)} held on the card)`;
    $('#status').textContent = statusText(view);
    $('#status').dataset.status = view.status;
    for (const el of document.querySelectorAll('[data-for="paid"]')) el.hidden = !paid;
    $('#together').textContent =
        `${clock(view.togetherSeconds)}, ${view.minutesSoFar} ${view.minutesSoFar === 1 ? 'minute' : 'minutes'} so far` +
        (!view.ended && view.togetherSeconds > 0 ? `, ${clock(left)} left` : '');

    const back = $('#back-to-payment');
    back.hidden = !(view.status === 'pending' && view.checkoutUrl);
    if (view.checkoutUrl) back.querySelector('a').href = view.checkoutUrl;

    $('#before').hidden = !(view.status === 'authorized' && !view.ended && !room);
    $('#join').disabled = joining;
    $('#join').textContent = joining ? 'Joining...' : 'Join the reading';
    $('#cancel').textContent = view.togetherSeconds > 0 ? 'End the reading' : 'Cancel the reading';

    $('#call').hidden = !room;
    if (!room) {
        showTile(tiles.peer, undefined);
        showTile(tiles.you, undefined);
        return;
    }
    const peer = [...room.remoteParticipants.values()][0];
    $('#play').hidden = room.playbackBlockedElements.length === 0;
    $('#call-state').textContent =
        room.state === 'reconnecting' ? 'Reconnecting...' : peer ? 'Connected. Minutes count while you are both here.' : `Waiting for ${other} to join...`;
    $('#paused').hidden = !moderationPaused(room);
    $('#peer .label').textContent = other;
    showTile(tiles.peer, peer);
    showTile(tiles.you, room.localParticipant);
}

/** The elements of one tile, and the tracks attached to them now. */
function tile(figure) {
    return {
        video: figure.querySelector('video'),
        placeholder: figure.querySelector('.no-video'),
        audio: figure.querySelector('audio'),
        flag: figure.querySelector('.flag'),
        videoTrack: null,
        audioTrack: null,
    };
}

function showTile(t, participant) {
    const camera = participant?.getPublication('camera');
    const microphone = participant?.getPublication('microphone');
    const video = camera?.track && !camera.muted ? camera.track : null;
    t.videoTrack = swap(t.video, t.videoTrack, video);
    t.video.hidden = !video;
    t.placeholder.hidden = Boolean(video);
    // You do not hear yourself.
    if (t.audio) t.audioTrack = swap(t.audio, t.audioTrack, participant && !participant.isLocal ? (microphone?.track ?? null) : null);

    // purpleUMe blurs or blacks out flagged video by itself (see the README).
    // These are only the words next to it.
    const flagged = camera?.moderation === 'flagged';
    t.flag.textContent = flagged ? (participant.isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation') : '';
}

/** Moves an element from the track it shows to another one. */
function swap(element, attached, track) {
    if (attached === track) return attached;
    attached?.detach(element);
    track?.attach(element);
    return track;
}

// Buttons ---------------------------------------------------------------

$('#join').addEventListener('click', () => void join());
$('#cancel').addEventListener('click', () => void end());
$('#end').addEventListener('click', () => void end());
$('#play').addEventListener('click', () => void room?.resumePlayback().then(render));

// Leaving the page leaves the call and turns the camera off.
window.addEventListener('pagehide', () => void room?.disconnect());

void load();

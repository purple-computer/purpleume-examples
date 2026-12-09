// The page: searching, the call, Next, Report and the text chat, with
// @purpleume/rtc from the import map in chat.html. The Django views
// (chat/views.py) decide who meets whom; this code only asks them and shows the call.
import { PurpleumeError, Room } from '@purpleume/rtc';

/** How long to wait for the other person to join the room before moving on. */
const PEER_TIMEOUT_MS = 15_000;

const SPENDING_LIMIT_NOTE = 'Video chat is not available right now: this site reached its monthly spending limit. Try again later.';

// The room object changes in place. These are the events after which the page
// has something new to show.
const REFRESH_ON = [
    'participantJoined',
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
    'messagesState',
];

const $ = (selector) => document.querySelector(selector);

const ui = {
    status: $('#status'),
    note: $('#note'),
    paused: $('#paused'),
    start: $('#start'),
    next: $('#next'),
    report: $('#report'),
    stop: $('#stop'),
    play: $('#play'),
    messages: $('#messages'),
    lines: $('#messages ol'),
    form: $('#messages form'),
    input: $('#messages input'),
    send: $('#messages button'),
};

const tiles = { stranger: tile($('#stranger')), you: tile($('#you')) };

/** @type {'idle' | 'searching' | 'connecting' | 'talking' | 'stopped'} */
let phase = 'idle';
let note = '';
/** @type {Room | null} */
let room = null;
// Every search, call and stop gets a new number. Work started for an older
// number stops as soon as it notices.
let generation = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Django's CSRF protection stays on: every POST sends the csrftoken cookie's
// value in the X-CSRFToken header. The session cookie says who this is.
function csrfToken() {
    return document.cookie.split('; ').find((c) => c.startsWith('csrftoken='))?.split('=')[1] ?? '';
}

function post(path) {
    return fetch(path, {
        method: 'POST',
        headers: { accept: 'application/json', 'X-CSRFToken': csrfToken() },
        credentials: 'same-origin',
    });
}

// With getToken, the SDK can fetch a new token when it has to reconnect.
async function getToken() {
    const res = await post('/api/token/');
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    return body.token;
}

async function hangUp() {
    const r = room;
    room = null;
    render();
    // disconnect() tells the server at once, so the other person sees us leave.
    if (r) await r.disconnect();
    await post('/api/leave/');
}

async function search(gen, why) {
    clearLines();
    note = why;
    phase = 'searching';
    render();
    while (gen === generation) {
        const res = await post('/api/match/');
        if (gen !== generation) return;
        const body = await res.json().catch(() => ({}));
        if (res.status === 403 && body.status === 'banned') return stopWith('You cannot be matched right now: you were reported or flagged by moderation.');
        // 429: too many requests; 503: the queue was busy for a moment.
        if (res.status === 429 || res.status === 503) {
            await sleep(5000);
            continue;
        }
        if (!res.ok) return stopWith(body.error ?? `The server answered ${res.status}.`);
        if (body.status === 'matched') return connect(gen, body.token);
        await sleep(1000);
    }
}

async function connect(gen, token) {
    phase = 'connecting';
    render();
    let r;
    try {
        r = await Room.connect(token, { getToken, messages: true });
    } catch (err) {
        if (gen !== generation) return;
        if (spendingLimit(err)) return stopWith(SPENDING_LIMIT_NOTE);
        return next(`Could not connect: ${message(err)}`);
    }
    if (gen !== generation) {
        await r.disconnect();
        return;
    }
    room = r;

    for (const event of REFRESH_ON) r.on(event, render);
    r.on('participantJoined', () => {
        phase = 'talking';
        render();
    });
    r.on('participantLeft', ({ reason }) => {
        if (gen !== generation) return;
        const why = reason === 'kicked' || reason === 'banned' || reason === 'moderation' ? 'The other person was removed.' : 'The other person left.';
        void next(why);
    });
    r.on('message', ({ payload, from }) => {
        if (from) addLine('them', payload);
    });
    r.on('disconnected', ({ reason, error }) => {
        if (gen !== generation) return;
        // The room was closed because your purpleUMe account reached its
        // spending limit: searching again would not help.
        if (spendingLimit(error)) return stopWith(SPENDING_LIMIT_NOTE);
        // Removed by the server: reported, or flagged by moderation.
        if (reason === 'kicked') return stopWith(`You were removed from the call${error?.reason ? ` (${error.reason})` : ''}.`);
        void next(`The call ended: ${reason}.`);
    });

    phase = r.remoteParticipants.size > 0 ? 'talking' : 'connecting';
    render();
    try {
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
    } catch (err) {
        if (gen !== generation) return;
        return stopWith(`Camera or microphone: ${message(err)}`);
    }
    render();

    // The other person may have closed the page just after the match.
    await sleep(PEER_TIMEOUT_MS);
    if (gen === generation && r.remoteParticipants.size === 0) void next('The other person did not connect.');
}

async function next(why) {
    const gen = ++generation;
    await hangUp();
    if (gen === generation) void search(gen, why);
}

async function stopWith(why) {
    ++generation;
    await hangUp();
    note = why;
    phase = 'stopped';
    render();
}

async function report() {
    const res = await post('/api/report/');
    await next(res.ok ? 'Thank you. The person you reported was removed.' : 'The report did not go through.');
}

async function send(text) {
    const r = room;
    if (!r || !text.trim()) return;
    try {
        try {
            await r.sendMessage(text, { topic: 'chat' });
        } catch (err) {
            // Just after messages open, the first send can still meet
            // not_connected: try once more a moment later.
            if (!(err instanceof PurpleumeError && err.code === 'not_connected')) throw err;
            await sleep(500);
            await r.sendMessage(text, { topic: 'chat' });
        }
        addLine('you', text);
    } catch (err) {
        note = `The message was not sent: ${message(err)}`;
        render();
    }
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

function message(err) {
    return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err);
}

// Drawing ---------------------------------------------------------------

function render() {
    const inCall = phase === 'connecting' || phase === 'talking';
    const peer = room ? [...room.remoteParticipants.values()][0] : undefined;

    ui.status.textContent = {
        idle: 'Press Start to meet someone.',
        searching: 'Looking for someone...',
        connecting: 'Connecting...',
        talking: room?.state === 'reconnecting' ? 'Reconnecting...' : 'Connected. Say hello.',
        stopped: 'Stopped.',
    }[phase];
    ui.note.textContent = note;
    ui.paused.hidden = !(room && moderationPaused(room));

    ui.start.hidden = !(phase === 'idle' || phase === 'stopped');
    ui.next.hidden = !inCall;
    ui.report.hidden = !(phase === 'talking' && peer);
    ui.stop.hidden = !(phase === 'searching' || inCall);
    ui.play.hidden = !(room && room.playbackBlockedElements.length > 0);

    showTile(tiles.stranger, peer);
    showTile(tiles.you, room?.localParticipant);

    ui.messages.hidden = !room;
    const canSend = Boolean(room && room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages);
    ui.input.disabled = !canSend;
    ui.send.disabled = !canSend || !ui.input.value.trim();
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

function clearLines() {
    ui.lines.replaceChildren();
}

function addLine(from, text) {
    const li = document.createElement('li');
    li.className = from;
    const who = document.createElement('b');
    who.textContent = from === 'you' ? 'You:' : 'Stranger:';
    // Text is set as text, never as HTML.
    li.append(who, ' ', text);
    ui.lines.append(li);
    ui.lines.scrollTop = ui.lines.scrollHeight;
}

// Buttons ---------------------------------------------------------------

ui.start.addEventListener('click', () => void search(++generation, ''));
ui.next.addEventListener('click', () => void next('You skipped.'));
ui.report.addEventListener('click', () => void report());
ui.stop.addEventListener('click', () => void stopWith(''));
ui.play.addEventListener('click', () => void room?.resumePlayback().then(render));
ui.input.addEventListener('input', render);
ui.form.addEventListener('submit', (e) => {
    e.preventDefault();
    void send(ui.input.value.slice(0, 500));
    ui.input.value = '';
    render();
});

// Leaving the page leaves the call and the queue, and turns the camera off.
window.addEventListener('pagehide', () => {
    ++generation;
    // sendBeacon cannot set headers: the CSRF token goes in the form instead.
    const form = new FormData();
    form.append('csrfmiddlewaretoken', csrfToken());
    navigator.sendBeacon('/api/leave/', form);
    void room?.disconnect();
});

// The SDK has loaded.
ui.start.disabled = false;
render();

// The phone: asks the server about calls once a second and shows the screen
// that fits (your matches, ringing, or the call), with @purpleume/rtc. The
// server (routes/api.php) decides who may call whom and mints the tokens; this
// code only asks it and shows the call. In your app, ringing may come through
// your push notifications or Laravel Reverb instead of asking once a second.
import { PurpleumeError, Room } from '@purpleume/rtc';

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

const $ = (selector) => document.querySelector(selector);

const ui = {
    note: $('#note'),
    idle: $('#idle'),
    incoming: $('#incoming'),
    outgoing: $('#outgoing'),
    call: $('#call'),
    status: $('#status'),
    paused: $('#paused'),
    serverMuted: $('#server-muted'),
    deviceError: $('#device-error'),
    remoteVideo: $('#remote-video'),
    remoteAudio: $('#remote-audio'),
    remoteOff: $('#remote-off'),
    remoteFlag: $('#remote-flag'),
    localVideo: $('#local-video'),
    localOff: $('#local-off'),
    localFlag: $('#local-flag'),
    mute: $('#mute'),
    camera: $('#camera'),
    play: $('#play'),
    report: $('#report'),
    confirmReport: $('#confirm-report'),
};

/** The call as the server last described it (see Call::viewFor), or null. */
let call = null;
/** A call this page has already left, and the words to show, before the server says so. */
let left = null;
let note = '';
/** The room of the call this page is in. */
let room = null;
/** The id of the call `room` belongs to, set as soon as joining starts. */
let joining = null;
let deviceError = '';
/** The tracks attached to the video and audio elements now. */
const attached = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function post(path, body) {
    return fetch(path, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body),
    });
}

async function poll() {
    for (;;) {
        const res = await fetch('/api/call', { headers: { accept: 'application/json' }, cache: 'no-store' }).catch(() => null);
        if (res?.status === 401) return location.reload();
        if (res?.ok) {
            call = (await res.json()).call;
            update();
        }
        await sleep(1000);
    }
}

/** Joins or leaves the room to match the call, then draws. */
function update() {
    const gone = call && left?.id === call.id;
    if (call && !gone && call.state === 'active' && joining !== call.id) void join(call);
    // The server says the call ended (the other person hung up or reported).
    if (room && (!call || call.id !== joining || call.state === 'ended')) void leave(null);
    render();
}

// Calling ---------------------------------------------------------------

async function start(to, name) {
    note = '';
    const res = await post('/api/call', { to });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
        call = body.call;
    } else if (body.error === 'busy') {
        note = `${name} is in another call, or you are.`;
    } else if (body.error === 'blocked') {
        note = `You cannot call ${name}.`;
    } else {
        note = body.error ?? `The server answered ${res.status}.`;
    }
    update();
}

async function accept() {
    const res = await post('/api/call/accept', { id: call.id });
    if (res.ok) call = (await res.json()).call;
    else note = 'The call is no longer ringing.';
    update();
}

/** Cancel, decline or hang up: the server works out which from the call's state. */
async function end(id) {
    const res = await post('/api/call/end', { id });
    if (res.ok) call = (await res.json()).call;
    update();
}

// The call --------------------------------------------------------------

async function join(c) {
    joining = c.id;
    // With getToken, the SDK can fetch a new token when it has to reconnect.
    // The server mints one only for the two people in this answered call.
    const getToken = async () => {
        const res = await post('/api/token', { id: c.id });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error);
        return body.token;
    };
    let r;
    try {
        r = await Room.connect(await getToken(), { getToken });
    } catch (err) {
        return ended(c, `The call ended: ${describe(err)}`, true);
    }
    if (joining !== c.id) return void r.disconnect();
    room = r;
    for (const event of REFRESH_ON) r.on(event, render);
    r.on('participantLeft', ({ reason }) => {
        // reconnect: they were away for a moment and may come back.
        if (reason === 'reconnect' || reason === 'replaced') return;
        const removed = reason === 'kicked' || reason === 'banned' || reason === 'moderation';
        ended(c, removed ? 'The call ended.' : `${c.peer.name} hung up.`);
    });
    r.on('disconnected', ({ reason, error }) => {
        if (reason === 'client_initiated') return;
        // kicked: the server removed us (a report, or moderation).
        ended(c, reason === 'kicked' ? 'You were removed from the call.' : `The call ended: ${error ? describe(error) : reason}`, reason !== 'kicked');
    });
    render();
    try {
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
    } catch (err) {
        deviceError = `Camera or microphone: ${describe(err)}`;
    }
    render();
}

/** The call ended without Hang up or Report. With tell, this page tells the server (the other side could not). */
function ended(c, words, tell = false) {
    if (left?.id === c.id) return;
    left = { id: c.id, note: words };
    void leave(tell ? c.id : null);
}

async function leave(endId) {
    const r = room;
    room = null;
    joining = left?.id ?? null;
    deviceError = '';
    for (const [element, track] of attached) track.detach(element);
    attached.clear();
    render();
    // disconnect() tells the server at once, so the other person sees us leave.
    if (r) await r.disconnect();
    if (endId) await end(endId);
}

async function hangUp() {
    const c = call;
    left = { id: c.id, note: 'Call ended.' };
    await leave(null);
    await end(c.id);
}

async function report() {
    const c = call;
    // Report first: the server removes the other person while they are still
    // in the call, so they cannot just stay in the room.
    const res = await post('/api/report', { id: c.id });
    left = { id: c.id, note: res.ok ? `You reported ${c.peer.name}. Thank you; the call has ended.` : 'The report did not go through.' };
    await leave(null);
    update();
}

async function toggle(source) {
    const publication = room?.localParticipant.getPublication(source);
    if (!publication) return;
    try {
        await room.localParticipant.setMuted(source, !publication.mutedByPublisher);
    } catch (err) {
        deviceError = describe(err);
    }
    render();
}

function describe(err) {
    if (err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit')) {
        // Joins are refused, and open rooms closed, once the account reaches its spending limit.
        return 'this app reached its monthly spending limit. Try again later.';
    }
    return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err?.message ?? err);
}

// Drawing ---------------------------------------------------------------

function render() {
    const gone = call && left?.id === call.id;
    const screen = !call || gone || call.state === 'ended' ? 'idle' : call.state === 'active' ? 'call' : call.direction;
    for (const name of ['idle', 'incoming', 'outgoing', 'call']) ui[name].hidden = screen !== name;
    for (const el of document.querySelectorAll('.peer')) el.textContent = call?.peer.name ?? '';
    ui.note.textContent = screen !== 'idle' ? '' : note || (gone ? left.note : call ? endedNote(call) : '');
    if (screen === 'call') renderCall();
}

function renderCall() {
    const peer = room ? [...room.remoteParticipants.values()][0] : undefined;
    const local = room?.localParticipant;
    const remoteCamera = peer?.getPublication('camera');
    const localCamera = local?.getPublication('camera');
    const localMic = local?.getPublication('microphone');

    ui.status.textContent = !room ? 'Connecting...' : room.state === 'reconnecting' ? 'Reconnecting...' : !peer ? `Waiting for ${call.peer.name}...` : '';
    show(ui.remoteVideo, remoteCamera?.track && !remoteCamera.muted ? remoteCamera.track : null);
    show(ui.remoteAudio, peer?.getPublication('microphone')?.track ?? null);
    show(ui.localVideo, localCamera?.track && !localCamera.mutedByPublisher ? localCamera.track : null);
    ui.remoteOff.hidden = !(peer && !ui.remoteVideo.srcObject);
    ui.remoteOff.textContent = `${call.peer.name} has the camera off`;
    ui.localOff.hidden = Boolean(localCamera?.track && !localCamera.mutedByPublisher);

    // purpleUMe blurs or blacks out flagged video by itself. These are only the words over it.
    ui.remoteFlag.hidden = remoteCamera?.moderation !== 'flagged';
    ui.localFlag.hidden = localCamera?.moderation !== 'flagged';
    // The account's moderation is paused (the Free plan's monthly limit, or a
    // sign-up under review): no video is analysed until it resumes.
    ui.paused.hidden = !(remoteCamera?.moderation === 'paused' || localCamera?.moderation === 'paused');
    // Someone muted your track through the REST API. Only the server can lift that mute.
    const byServer = [localMic?.mutedByServer && 'microphone', localCamera?.mutedByServer && 'camera'].filter(Boolean);
    ui.serverMuted.hidden = byServer.length === 0;
    ui.serverMuted.textContent = `Your ${byServer.join(' and ')} ${byServer.length > 1 ? 'are' : 'is'} muted by the app, and only the app can turn ${byServer.length > 1 ? 'them' : 'it'} back on.`;
    ui.deviceError.hidden = !deviceError;
    ui.deviceError.textContent = deviceError;

    ui.mute.textContent = localMic?.mutedByPublisher ? 'Unmute' : 'Mute';
    ui.mute.disabled = !localMic || localMic.mutedByServer;
    ui.camera.textContent = localCamera?.mutedByPublisher ? 'Camera on' : 'Camera off';
    ui.camera.disabled = !localCamera || localCamera.mutedByServer;
    ui.play.hidden = !(room && room.playbackBlockedElements.length > 0);
    ui.report.disabled = !room;
}

/** Shows a track in an element, or hides the element. */
function show(element, track) {
    const before = attached.get(element);
    if (before !== track) {
        before?.detach(element);
        if (track) track.attach(element);
        if (track) attached.set(element, track);
        else attached.delete(element);
    }
    if (element instanceof HTMLVideoElement) element.hidden = !track;
}

function endedNote(c) {
    const name = c.peer.name;
    const outgoing = c.direction === 'outgoing';
    switch (c.reason) {
        case 'canceled':
            return outgoing ? '' : `Missed call from ${name}.`;
        case 'declined':
            return outgoing ? `${name} declined.` : '';
        case 'missed':
            return outgoing ? `${name} did not answer.` : `Missed call from ${name}.`;
        case 'hung_up':
            return c.endedByMe ? 'Call ended.' : `${name} hung up.`;
        case 'lost':
            return 'The call ended: the connection was lost.';
        case 'reported':
            return c.endedByMe ? `You reported ${name}.` : 'The call ended.';
        case 'moderation':
            return 'The call was ended because of the video.';
        default:
            return '';
    }
}

// Buttons ---------------------------------------------------------------

for (const button of document.querySelectorAll('[data-call]')) {
    button.addEventListener('click', () => void start(button.dataset.call, button.dataset.name));
}
$('#accept').addEventListener('click', () => void accept());
$('#decline').addEventListener('click', () => void end(call.id));
$('#cancel').addEventListener('click', () => void end(call.id));
$('#hang-up').addEventListener('click', () => void hangUp());
ui.mute.addEventListener('click', () => void toggle('microphone'));
ui.camera.addEventListener('click', () => void toggle('camera'));
ui.play.addEventListener('click', () => void room?.resumePlayback().then(render));
ui.report.addEventListener('click', () => {
    ui.report.hidden = true;
    ui.confirmReport.hidden = false;
});
$('#report-no').addEventListener('click', () => {
    ui.report.hidden = false;
    ui.confirmReport.hidden = true;
});
$('#report-yes').addEventListener('click', () => {
    ui.report.hidden = false;
    ui.confirmReport.hidden = true;
    void report();
});

// Closing the page ends the call or the ringing, and turns the camera off.
window.addEventListener('pagehide', () => {
    if (call && call.state !== 'ended') {
        navigator.sendBeacon('/api/call/end', new Blob([JSON.stringify({ id: call.id })], { type: 'application/json' }));
    }
    void room?.disconnect();
});

render();
void poll();

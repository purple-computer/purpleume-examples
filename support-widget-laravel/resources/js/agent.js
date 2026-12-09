// The agents' console: sign in, see who is waiting, answer, talk.
import { Room, PurpleumeError } from './rtc.js';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room = null;
let callId = null;
let timer = null;

async function api(path, payload) {
    const res = await fetch(`/api/agent/${path}`, payload === undefined
        ? { headers: { accept: 'application/json' } }
        : { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) signedOut();
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    return body;
}

function signedOut() {
    clearTimeout(timer);
    $('console').hidden = true;
    $('sign-in').hidden = false;
}

function signedIn(name) {
    $('me').textContent = name;
    $('sign-in').hidden = true;
    $('console').hidden = false;
    refresh();
}

/** Shows the queue, every 2 seconds. */
async function refresh() {
    clearTimeout(timer);
    try {
        const { waiting } = await api('queue');
        $('empty').hidden = waiting.length > 0;
        $('queue').replaceChildren(...waiting.map((v) => {
            const tr = document.createElement('tr');
            const answer = document.createElement('button');
            answer.textContent = 'Answer';
            answer.disabled = room !== null;
            answer.onclick = () => accept(v);
            const cells = [v.name, v.page || v.site, `${v.waitedSeconds} s`];
            tr.append(...cells.map((text) => Object.assign(document.createElement('td'), { textContent: text })));
            const td = document.createElement('td');
            td.append(answer);
            tr.append(td);
            return tr;
        }));
    } catch (err) {
        if ($('console').hidden) return;
        show(err.message);
    }
    if (!$('console').hidden) timer = setTimeout(refresh, 2000);
}

async function accept(visitor) {
    show(`Answering ${visitor.name}...`);
    let mine = null;
    try {
        const r = await api('accept', { id: visitor.id });
        callId = visitor.id;
        $('visitor').textContent = r.visitor.name;
        $('visitor-page').textContent = r.visitor.page || r.visitor.site;
        // With getToken, the SDK fetches a new token itself when it reconnects.
        room = await Room.connect(r.token, { getToken: async () => (await api('token', { id: callId })).token });
        mine = room;

        room.on('trackSubscribed', ({ track }) => {
            const el = track.attach();
            if (track.kind === 'video') $('remote').querySelector('video')?.remove();
            else el.hidden = true;
            $('remote').append(el);
        });
        room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
        room.on('participantLeft', () => hangUp('The visitor left.'));
        room.on('disconnected', ({ reason }) => { if (room) hangUp(`The call ended (${reason}).`); });
        room.on('reconnecting', () => show('Reconnecting...'));
        room.on('reconnected', () => show(''));
        room.on('playbackBlocked', () => { $('sound').hidden = false; });

        $('in-call').hidden = false;
        show('');
        refresh();
        const camera = await room.localParticipant.publishCamera();
        $('local').replaceChildren(camera.track.attach());
        await room.localParticipant.publishMicrophone();
    } catch (err) {
        // Hung up before the camera or microphone was on: nothing to report.
        if (mine && room !== mine) return;
        show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message);
        if (room) await hangUp(null);
        else refresh();
    }
}

/** Ends the call: the server closes the room, so the visitor's widget leaves too. */
async function hangUp(text) {
    const r = room;
    const id = callId;
    room = null;
    callId = null;
    $('in-call').hidden = true;
    $('remote').replaceChildren();
    $('local').replaceChildren();
    $('sound').hidden = true;
    $('mute').textContent = 'Mute';
    $('camera').textContent = 'Camera off';
    $('screen').textContent = 'Share screen';
    if (text !== null) show(text);
    await r?.disconnect().catch(() => {});
    if (id) await api('end', { id }).catch(() => {});
    refresh();
}

$('sign-in').onsubmit = async (event) => {
    event.preventDefault();
    try {
        const r = await api('session', { passcode: $('passcode').value, name: $('agent-name').value });
        $('passcode').value = '';
        show('');
        signedIn(r.name);
    } catch (err) {
        show(err.message);
    }
};

$('sign-out').onclick = async () => {
    if (room) await hangUp('');
    await fetch('/api/agent/session', { method: 'DELETE' });
    signedOut();
};

$('hang-up').onclick = () => hangUp('Call ended.');
$('mute').onclick = async () => {
    const muted = $('mute').textContent === 'Mute';
    await room.localParticipant.setMuted('microphone', muted);
    $('mute').textContent = muted ? 'Unmute' : 'Mute';
};
$('camera').onclick = async () => {
    const off = $('camera').textContent === 'Camera off';
    await room.localParticipant.setMuted('camera', off);
    $('camera').textContent = off ? 'Camera on' : 'Camera off';
};
// Only the agent's token allows the screen source.
$('screen').onclick = async () => {
    try {
        if ($('screen').textContent === 'Share screen') {
            const pub = await room.localParticipant.publishScreen({ contentHint: 'detail' });
            $('screen').textContent = 'Stop sharing';
            // Stopping from the browser's own controls unpublishes the track.
            pub.track.mediaStreamTrack?.addEventListener('ended', () => { $('screen').textContent = 'Share screen'; });
        } else {
            await room.localParticipant.unpublish('screen');
            $('screen').textContent = 'Share screen';
        }
    } catch (err) {
        show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message);
    }
};
$('sound').onclick = async () => {
    await room.resumePlayback();
    $('sound').hidden = room.playbackBlockedElements.length === 0;
};

const session = await (await fetch('/api/agent/session')).json().catch(() => ({}));
if (session.signedIn) signedIn(session.name);
else {
    signedOut();
    if (session.error) show(session.error);
}

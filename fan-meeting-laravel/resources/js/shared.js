// What the fan's page and the talent's page share: requests to the server,
// joining the room, the countdown and the video tiles.
import { PurpleumeError, Room } from '@purpleume/rtc';

/** Topic of the server's message when a turn starts (Meeting::TURN_TOPIC). */
export const TURN_TOPIC = 'turn';

export const $ = (selector) => document.querySelector(selector);

export async function post(path, body) {
    const res = await fetch(path, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? data.message ?? `The server answered ${res.status}.`);
    return data;
}

export async function getJson(path) {
    const res = await fetch(path, { headers: { accept: 'application/json' }, cache: 'no-store' });
    return { status: res.status, ok: res.ok, body: await res.json().catch(() => ({})) };
}

export function message(err) {
    return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err?.message ?? err);
}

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
    'trackModerationStatus',
    'reconnecting',
    'reconnected',
    'playbackBlocked',
];

/**
 * Joins the event's room with a token from `tokenPath`, publishes the camera
 * and the microphone, and calls `render` whenever there is something new to
 * show once the page holds the room. `onTurn` gets the end time from the
 * server's `turn` message.
 */
export async function join(tokenPath, { render, onTurn, onDisconnected }) {
    // With getToken, the SDK fetches a new token when it has to reconnect.
    const getToken = async () => (await post(tokenPath)).token;
    // messages: true opens the connection that carries the server's `turn` message.
    const room = await Room.connect(await getToken(), { getToken, messages: true });
    for (const event of REFRESH_ON) room.on(event, render);
    room.on('message', ({ topic, payload, from }) => {
        // No `from`: your server sent it through the REST API, not a participant.
        if (topic === TURN_TOPIC && !from) onTurn(JSON.parse(payload).endsAt);
    });
    room.on('disconnected', (event) => onDisconnected(event));
    await room.localParticipant.publishCamera();
    await room.localParticipant.publishMicrophone();
    return room;
}

/** Shows a countdown to `endsAt` (this computer's clock) in `element`, four times a second. */
export function countdown(element, getEndsAt) {
    const draw = () => {
        const endsAt = getEndsAt();
        if (!endsAt) {
            element.className = 'muted';
            element.textContent = 'The countdown starts when both of you are in the room.';
            return;
        }
        const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
        element.className = left <= 10 ? 'clock warn' : 'clock';
        element.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}${left <= 10 && left > 0 ? ' - time to say goodbye' : ''}`;
    };
    draw();
    return setInterval(draw, 250);
}

/** The talent large, the fan beside: one figure per person, the tracks attached to it. */
export class Tiles {
    constructor(container) {
        this.container = container;
        /** @type {Map<string, { figure: HTMLElement, video: HTMLVideoElement, off: HTMLElement, audio: HTMLAudioElement, caption: HTMLElement, videoTrack: any, audioTrack: any }>} */
        this.tiles = new Map();
    }

    render(room) {
        const people = room ? [room.localParticipant, ...room.remoteParticipants.values()] : [];
        people.sort((a, b) => Number(b.identity === 'talent') - Number(a.identity === 'talent'));
        for (const [identity, t] of this.tiles) {
            if (!people.some((p) => p.identity === identity)) {
                t.videoTrack?.detach(t.video);
                t.audioTrack?.detach(t.audio);
                t.figure.remove();
                this.tiles.delete(identity);
            }
        }
        for (const p of people) {
            const t = this.tiles.get(p.identity) ?? this.add(p.identity);
            this.container.append(t.figure); // keeps the order: the talent first
            const camera = p.getPublication('camera');
            const video = camera?.track && !camera.muted ? camera.track : null;
            t.videoTrack = swap(t.video, t.videoTrack, video);
            t.video.hidden = !video;
            t.off.hidden = Boolean(video);
            // You do not hear yourself.
            t.audioTrack = swap(t.audio, t.audioTrack, p.isLocal ? null : (p.getPublication('microphone')?.track ?? null));
            const name = p.name || p.identity;
            // purpleUMe blurs or blacks out flagged video by itself; these are only the words.
            const flagged = camera?.moderation === 'flagged' ? ' - hidden by moderation' : '';
            t.caption.textContent = `${p.isLocal ? `${name} (you)` : name}${flagged}`;
        }
    }

    add(identity) {
        const figure = document.createElement('figure');
        figure.dataset.identity = identity;
        const video = document.createElement('video');
        video.playsInline = true;
        video.muted = true;
        const off = document.createElement('div');
        off.className = 'off';
        off.textContent = 'Camera off';
        const audio = document.createElement('audio');
        const caption = document.createElement('figcaption');
        figure.append(video, off, audio, caption);
        const t = { figure, video, off, audio, caption, videoTrack: null, audioTrack: null };
        this.tiles.set(identity, t);
        return t;
    }
}

/** Moves an element from the track it shows to another one. */
function swap(element, attached, track) {
    if (attached === track) return attached;
    attached?.detach(element);
    track?.attach(element);
    return track;
}

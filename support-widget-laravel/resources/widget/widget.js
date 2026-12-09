// The support widget. A site embeds it with one line:
//
//   <script src="https://support.example.com/widget.js" async></script>
//
// Optional attributes on that tag:
//   data-label="Talk to us on video"   the button's text
//   data-title="Video support"         the panel's title
//
// Everything is drawn inside a shadow root, so the site's CSS does not reach
// it and its CSS does not reach the site. Nothing else is loaded until the
// visitor starts a call: then the browser SDK comes from the same server
// (/widget/rtc.js, built by Vite).
(() => {
    const script = document.currentScript;
    if (!script || window.__purpleumeSupportWidget) return;
    window.__purpleumeSupportWidget = true;

    const base = new URL('.', script.src);
    const label = script.dataset.label || 'Talk to us on video';
    const title = script.dataset.title || 'Video support';

    const host = document.createElement('div');
    host.style.cssText = 'all: initial; position: fixed; right: 20px; bottom: 20px; z-index: 2147483000;';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
        <style>
            :host { all: initial; }
            * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
            button { font-size: 14px; font-weight: 600; line-height: 1; border: 0; border-radius: 999px; cursor: pointer; padding: 10px 16px; }
            button:disabled { opacity: .5; cursor: default; }
            .launch { background: #3f3a8f; color: #fff; padding: 14px 20px; box-shadow: 0 6px 20px rgb(0 0 0 / .25); }
            .panel { width: 340px; max-width: calc(100vw - 40px); background: #fff; color: #1d1b2e; border-radius: 14px;
                              box-shadow: 0 10px 40px rgb(0 0 0 / .3); overflow: hidden; font-size: 14px; line-height: 1.45; }
            header { display: flex; justify-content: space-between; align-items: center; padding: 12px 14px; background: #3f3a8f; color: #fff; font-weight: 600; }
            header button { background: transparent; color: #fff; padding: 4px 8px; font-size: 18px; }
            .body { padding: 14px; display: grid; gap: 10px; }
            input { font: inherit; padding: 8px 10px; border: 1px solid #c9c6da; border-radius: 8px; width: 100%; }
            .primary { background: #3f3a8f; color: #fff; }
            .secondary { background: #e3e1f0; color: #1d1b2e; }
            .danger { background: #c0392b; color: #fff; }
            .stage { position: relative; background: #000; aspect-ratio: 4 / 3; border-radius: 10px; overflow: hidden; }
            .stage video { width: 100%; height: 100%; object-fit: cover; display: block; }
            .remote { width: 100%; height: 100%; }
            .remote video { display: none; }
            .remote video:last-of-type { display: block; object-fit: contain; }
            .self { position: absolute; right: 8px; bottom: 8px; width: 30%; aspect-ratio: 4 / 3; border-radius: 6px; overflow: hidden; border: 2px solid #fff; background: #222; }
            .controls { display: flex; flex-wrap: wrap; gap: 6px; }
            .status { color: #4d4a63; margin: 0; }
            [hidden] { display: none !important; }
        </style>
        <button class="launch" part="launch"></button>
        <div class="panel" hidden>
            <header><span class="title"></span><button class="close" aria-label="Close">&times;</button></header>
            <div class="body">
                <form class="start">
                    <div style="display:grid;gap:10px">
                        <label>Your name (optional)<input class="name" maxlength="40" autocomplete="name"></label>
                        <button class="primary" type="submit">Start video call</button>
                    </div>
                </form>
                <div class="stage" hidden><div class="remote"></div><div class="self"></div></div>
                <p class="status" role="status"></p>
                <div class="controls" hidden>
                    <button class="secondary mute">Mute</button>
                    <button class="secondary camera">Camera off</button>
                    <button class="secondary sound" hidden>Play sound</button>
                    <button class="danger hangup">Hang up</button>
                </div>
                <button class="secondary cancel" hidden>Cancel</button>
            </div>
        </div>`;
    if (document.body) document.body.append(host);
    else document.addEventListener('DOMContentLoaded', () => document.body.append(host));

    const $ = (sel) => root.querySelector(sel);
    $('.launch').textContent = label;
    $('.title').textContent = title;
    const show = (text) => { $('.status').textContent = text; };

    let ticket = null; // { ticket, key }: only this widget holds the key
    let room = null;
    let timer = null;
    let sdk = null;

    async function post(path, payload, keepalive = false) {
        // A site missing from ALLOWED_ORIGINS gets no CORS headers, and the
        // browser reports that as a network error.
        const res = await fetch(new URL(`api/${path}`, base), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
            keepalive,
        }).catch(() => { throw new Error('Cannot reach the support server from this site'); });
        const body = await res.json().catch(() => ({}));
        if (!res.ok && res.status !== 404) throw new Error(body.error || `HTTP ${res.status}`);
        return body;
    }

    function resetView() {
        clearTimeout(timer);
        $('.start').hidden = false;
        $('.stage').hidden = true;
        $('.controls').hidden = true;
        $('.cancel').hidden = true;
        $('.sound').hidden = true;
        $('.mute').textContent = 'Mute';
        $('.camera').textContent = 'Camera off';
        $('.remote').replaceChildren();
        $('.self').replaceChildren();
        $('.start button').disabled = false;
    }

    /** Leaves the queue or the call, and tells the server. */
    async function finish(text) {
        const t = ticket;
        ticket = null;
        clearTimeout(timer);
        const r = room;
        room = null;
        resetView();
        show(text);
        if (r) await r.disconnect().catch(() => {});
        if (t) await post('visitor/end', t, true).catch(() => {});
    }

    $('.launch').onclick = () => {
        $('.launch').hidden = true;
        $('.panel').hidden = false;
    };
    $('.close').onclick = async () => {
        if (ticket || room) await finish('');
        $('.panel').hidden = true;
        $('.launch').hidden = false;
    };

    $('.start').onsubmit = async (event) => {
        event.preventDefault();
        $('.start button').disabled = true;
        show('Connecting...');
        try {
            // Fetch the SDK while the visitor waits: the same server, one ES module.
            sdk ??= import(new URL('widget/rtc.js', base).href);
            ticket = await post('visitor/call', { name: $('.name').value, page: location.href });
            $('.start').hidden = true;
            $('.cancel').hidden = false;
            show('Waiting for an agent...');
            poll();
        } catch (err) {
            ticket = null;
            $('.start button').disabled = false;
            show(String(err.message || err));
        }
    };

    $('.cancel').onclick = () => finish('You left the queue.');
    $('.hangup').onclick = () => finish('Call ended. Thank you.');

    async function poll() {
        if (!ticket) return;
        try {
            const r = await post('visitor/wait', ticket);
            if (!ticket) return;
            if (r.status === 'accepted') return join(r.token, r.agentName);
            if (r.status !== 'waiting') return finish('The call ended.');
            show(r.position > 1 ? `Waiting for an agent... ${r.position - 1} ahead of you` : 'Waiting for an agent...');
        } catch (err) {
            show(`Still trying... (${err.message})`);
        }
        timer = setTimeout(poll, 2000);
    }

    // The SDK asks for this when it reconnects: the same ticket gives a new token.
    async function getToken() {
        if (!ticket) throw new Error('the call ended');
        const r = await post('visitor/wait', ticket);
        if (r.status !== 'accepted') throw new Error('the call ended');
        return r.token;
    }

    async function join(token, agentName) {
        $('.cancel').hidden = true;
        show(`Connecting to ${agentName || 'an agent'}...`);
        try {
            const { Room, PurpleumeError } = await sdk;
            try {
                room = await Room.connect(token, { getToken });
            } catch (err) {
                throw err instanceof PurpleumeError ? new Error(`${err.code}: ${err.message}`) : err;
            }
            room.on('trackSubscribed', ({ track }) => {
                const el = track.attach();
                if (track.kind === 'video') $('.remote').append(el); // the newest video shows: a shared screen over the camera
                else { el.hidden = true; $('.remote').append(el); }
            });
            room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
            room.on('participantLeft', () => finish('The agent ended the call. Thank you.'));
            room.on('disconnected', ({ reason }) => {
                if (room) finish(reason === 'room_closed' ? 'Call ended. Thank you.' : `The call ended (${reason}).`);
            });
            room.on('reconnecting', () => show('Reconnecting...'));
            room.on('reconnected', () => show(`On a call with ${agentName || 'an agent'}`));
            // Some browsers, and some iframes, do not play sound until a click.
            room.on('playbackBlocked', () => { $('.sound').hidden = false; });

            $('.stage').hidden = false;
            $('.controls').hidden = false;
            show(`On a call with ${agentName || 'an agent'}`);
            const camera = await room.localParticipant.publishCamera();
            $('.self').replaceChildren(camera.track.attach());
            await room.localParticipant.publishMicrophone();
        } catch (err) {
            await finish(String(err.message || err));
        }
    }

    $('.mute').onclick = async () => {
        const muted = $('.mute').textContent === 'Mute';
        await room?.localParticipant.setMuted('microphone', muted);
        $('.mute').textContent = muted ? 'Unmute' : 'Mute';
    };
    $('.camera').onclick = async () => {
        const off = $('.camera').textContent === 'Camera off';
        await room?.localParticipant.setMuted('camera', off);
        $('.camera').textContent = off ? 'Camera on' : 'Camera off';
    };
    $('.sound').onclick = async () => {
        await room?.resumePlayback();
        $('.sound').hidden = (room?.playbackBlockedElements.length ?? 0) === 0;
    };

    // Leaving the page leaves the queue too.
    window.addEventListener('pagehide', () => {
        if (ticket) post('visitor/end', ticket, true).catch(() => {});
    });
})();

// The talent's page: the room for the whole event, the fan with the countdown,
// and the staff's controls. Its poll of /api/host/state moves the event on too.
import { $, countdown, getJson, join, message, post, Tiles } from './shared.js';

const signIn = $('#sign-in');
if (signIn) {
    signIn.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
            await post('/api/host', { passcode: signIn.passcode.value });
            location.reload();
        } catch (err) {
            $('#sign-in-error').textContent = err.message;
        }
    });
} else {
    startConsole();
}

function startConsole() {
    const ui = {
        startRow: $('#start-row'),
        start: $('#start'),
        room: $('#room'),
        roomState: $('#room-state'),
        with: $('#with'),
        clock: $('#clock'),
        play: $('#play'),
        leave: $('#leave'),
        error: $('#error'),
        now: $('#now'),
        end: $('#end'),
        pause: $('#pause'),
        queue: $('#queue'),
        issue: $('#issue'),
        tickets: $('#tickets'),
    };
    const tiles = new Tiles($('#tiles'));

    let room = null;
    let state = { current: null, queued: [], paused: false };
    let offset = 0;
    let fromMessage = 0;

    const endsAt = () => {
        if (state.current?.status !== 'live') return 0;
        return Math.max(fromMessage, state.current.endsAt) - offset;
    };
    countdown(ui.clock, endsAt);

    function render() {
        ui.startRow.hidden = Boolean(room);
        ui.room.hidden = !room;
        ui.roomState.textContent = room?.state === 'connected' ? 'In the room' : room?.state === 'reconnecting' ? 'Reconnecting...' : 'Connecting...';
        ui.play.hidden = !(room && room.playbackBlockedElements.length > 0);
        ui.with.textContent = state.current ? `With ${state.current.name}` : 'Waiting for the next fan.';
        ui.clock.hidden = !state.current;
        tiles.render(room);

        ui.now.textContent = `Now: ${state.current ? `${state.current.name} (${state.current.status})` : 'nobody'}`;
        ui.end.hidden = !state.current;
        ui.pause.textContent = state.paused ? 'Resume the queue' : 'Pause the queue';
        ui.queue.textContent = `Queue (${state.queued.length}): ${state.queued.map((f) => f.name).join(', ') || 'empty'}`;
    }

    async function refresh() {
        const res = await getJson('/api/host/state');
        if (res.status === 401) return location.reload();
        if (!res.ok) return;
        state = res.body;
        offset = state.now - Date.now();
        render();
    }

    async function loadTickets() {
        const res = await getJson('/api/host/tickets');
        if (!res.ok) return;
        ui.tickets.replaceChildren(
            ...res.body.tickets.map((t) => {
                const li = document.createElement('li');
                li.dataset.status = t.status;
                const link = document.createElement('span');
                link.className = 'link';
                link.textContent = t.link;
                const status = document.createElement('span');
                // Names are set as text, never as HTML.
                status.textContent = t.name ? `${t.status}, ${t.name}` : t.status;
                li.append(link, status);
                return li;
            }),
        );
    }

    async function act(path, body) {
        try {
            await post(path, body);
            ui.error.textContent = '';
        } catch (err) {
            ui.error.textContent = err.message;
        }
        await refresh();
        await loadTickets();
    }

    ui.start.addEventListener('click', async () => {
        ui.start.disabled = true;
        ui.error.textContent = '';
        try {
            room = await join('/api/host/token', {
                render,
                onTurn: (end) => (fromMessage = end),
                onDisconnected: ({ reason }) => {
                    room = null;
                    if (reason !== 'client_initiated') ui.error.textContent = `Left the room: ${reason}.`;
                    render();
                },
            });
        } catch (err) {
            ui.error.textContent = `Could not join: ${message(err)}`;
        } finally {
            ui.start.disabled = false;
            render();
        }
    });
    ui.leave.addEventListener('click', () => void room?.disconnect());
    ui.play.addEventListener('click', () => void room?.resumePlayback().then(render));
    ui.end.addEventListener('click', () => void act('/api/host/control', { action: 'end' }));
    ui.pause.addEventListener('click', () => void act('/api/host/control', { action: state.paused ? 'resume' : 'pause' }));
    ui.issue.addEventListener('submit', (e) => {
        e.preventDefault();
        void act('/api/host/tickets', { count: Number(ui.issue.count.value), turnSeconds: Number(ui.issue.turnSeconds.value) });
    });

    void refresh();
    void loadTickets();
    // Each poll moves the event on, and the ticket list follows.
    setInterval(() => void refresh(), 2000);
    setInterval(() => void loadTickets(), 5000);
}

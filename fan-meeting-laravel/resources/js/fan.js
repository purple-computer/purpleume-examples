// The fan's page: ticket, queue, the call with the countdown, thank you. The
// server (FanController) decides whose turn it is; this page asks it every two
// seconds and joins the talent's room when the turn comes.
import { $, countdown, getJson, join, message, post, Tiles } from './shared.js';

const ui = {
    loading: $('#loading'),
    redeem: $('#redeem'),
    again: $('#again'),
    redeemError: $('#redeem-error'),
    waiting: $('#waiting'),
    talk: $('#talk'),
    clock: $('#clock'),
    play: $('#play'),
    talkError: $('#talk-error'),
    thanks: $('#thanks'),
};
const tiles = new Tiles($('#tiles'));

let room = null;
let joining = false;
let turn = null;
// The server's clock minus this computer's.
let offset = 0;
// The end of the turn from the server's `turn` message, in the server's clock.
let fromMessage = 0;

const endsAt = () => {
    const serverEndsAt = Math.max(fromMessage, turn?.endsAt ?? 0);
    return serverEndsAt ? serverEndsAt - offset : 0;
};
countdown(ui.clock, endsAt);

function show(section) {
    for (const el of [ui.loading, ui.redeem, ui.waiting, ui.talk, ui.thanks]) el.hidden = el !== section;
}

function render() {
    tiles.render(room);
    ui.play.hidden = !(room && room.playbackBlockedElements.length > 0);
}

async function refresh() {
    const res = await getJson('/api/turn');
    if (res.status === 401) return showRedeem(false);
    if (!res.ok) return;
    turn = res.body;
    offset = turn.now - Date.now();
    if (turn.status === 'unused') return showRedeem(true);
    if (turn.status === 'queued') {
        ui.waiting.textContent = `Hello ${turn.name}. You are number ${turn.position} in the queue; each turn is ${turn.turnSeconds} seconds. Keep this page open: your camera turns on when it is your turn.`;
        return show(ui.waiting);
    }
    if (turn.status === 'used') {
        await leave();
        ui.thanks.textContent = `Thank you for coming, ${turn.name}!`;
        return show(ui.thanks);
    }
    // called or live: it is this fan's turn.
    show(ui.talk);
    if (!room && !joining) void enter();
}

async function enter() {
    joining = true;
    ui.talkError.textContent = '';
    try {
        room = await join('/api/token', {
            render,
            onTurn: (end) => (fromMessage = end),
            // Removed when time is up, or the staff ended the turn: ask the server what now.
            onDisconnected: () => {
                room = null;
                render();
                void refresh();
            },
        });
        render();
    } catch (err) {
        ui.talkError.textContent = `Could not join: ${message(err)}`;
        await leave();
    } finally {
        joining = false;
    }
}

async function leave() {
    const r = room;
    room = null;
    render();
    if (r) await r.disconnect();
}

function showRedeem(again) {
    ui.again.hidden = !again;
    // A ticket link: /?code=... The code is not a token; the server checks it.
    const code = new URLSearchParams(location.search).get('code');
    const input = ui.redeem.elements.namedItem('code');
    if (code && !input.value) input.value = code;
    show(ui.redeem);
}

ui.redeem.addEventListener('submit', async (e) => {
    e.preventDefault();
    ui.redeemError.textContent = '';
    try {
        const fields = ui.redeem.elements;
        await post('/api/redeem', { code: fields.namedItem('code').value.trim(), name: fields.namedItem('name').value });
        history.replaceState(null, '', '/');
        await refresh();
    } catch (err) {
        ui.redeemError.textContent = err.message;
    }
});
ui.play.addEventListener('click', () => void room?.resumePlayback().then(render));

void refresh();
setInterval(() => void refresh(), 2000);

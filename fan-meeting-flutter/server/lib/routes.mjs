// The server's routes, written against the web's Request and Response so the
// same code runs as Vercel Functions (api/) and as a Node server (server.mjs)
// on your computer, Railway or any container host.
import { bearer, cleanText, clientIp, ConfigError, json, readJson } from './http.mjs';
import { signIn, isHostSession } from './host.mjs';
import { kv, withLock } from './kv.mjs';
import { current, endTurn, fanToken, issueTickets, queued, redeem, talentToken, tick, ticketByCode, ticketById } from './meeting.mjs';

const moveOn = (store) => withLock(store, 'tick', () => tick(store));

// The fan's routes. The app keeps the ticket code after redeeming it and
// sends it as `Authorization: Bearer <code>`.
const fan = {
  // POST /api/redeem {"code", "name"}: a ticket joins the queue.
  'POST /api/redeem': async (request, store) => {
    const body = await readJson(request);
    const t = await ticketByCode(store, body.code);
    if (!t) return json({ error: 'This ticket is not valid.' }, 404);
    if (t.status === 'used') return json({ error: 'This ticket has been used.' }, 410);
    const name = cleanText(body.name, 30);
    if (t.status === 'unused' && !name) return json({ error: 'type the name the talent will see' }, 400);
    const r = await redeem(store, t, name);
    return json({ status: r.status, name: r.name, turnSeconds: r.turnSeconds });
  },

  // GET /api/turn: the fan's place in the queue, or their turn. Moves the event on.
  'GET /api/turn': async (request, store) => {
    if (!(await ticketByCode(store, bearer(request)))) return json({ error: 'redeem a ticket first' }, 401);
    await moveOn(store);
    const t = await ticketByCode(store, bearer(request));
    const position = (await queued(store)).findIndex((q) => q.id === t.id) + 1;
    return json({ status: t.status, name: t.name, position, turnSeconds: t.turnSeconds, endsAt: t.endsAt, now: Date.now() });
  },

  // POST /api/token: the fan's token, only while it is their turn.
  'POST /api/token': async (request, store) => {
    const t = await ticketByCode(store, bearer(request));
    if (!t) return json({ error: 'redeem a ticket first' }, 401);
    const token = fanToken(t);
    return token ? json({ token }) : json({ error: 'It is not your turn.' }, 403);
  },
};

const brief = (t) => ({ id: t.id, name: t.name, status: t.status, endsAt: t.endsAt });

// The talent's and the staff's routes, with the session from POST /api/host.
const host = {
  'GET /api/host/state': async (request, store) => {
    const turn = await moveOn(store);
    return json({
      current: turn ? brief(turn) : null,
      queued: (await queued(store)).map(brief),
      paused: (await store.get('paused')) === true,
      now: Date.now(),
    });
  },

  'POST /api/host/token': async () => json({ token: talentToken() }),

  // The tickets issued, with their codes for the staff to hand out.
  'GET /api/host/tickets': async (request, store) => {
    const ids = (await store.list('tickets')).slice(-100);
    const tickets = (await Promise.all(ids.map((id) => ticketById(store, id)))).filter(Boolean);
    return json({ tickets: tickets.map((t) => ({ ...brief(t), code: t.code, turnSeconds: t.turnSeconds })) });
  },

  // POST /api/host/tickets {"count", "turnSeconds"}: stands in for your checkout.
  'POST /api/host/tickets': async (request, store) => {
    const body = await readJson(request);
    const count = Number(body.count);
    const turnSeconds = Number(body.turnSeconds);
    if (!Number.isInteger(count) || count < 1 || count > 50) return json({ error: 'count: 1 to 50' }, 400);
    if (!Number.isInteger(turnSeconds) || turnSeconds < 15 || turnSeconds > 600) return json({ error: 'turnSeconds: 15 to 600' }, 400);
    return json({ issued: (await issueTickets(store, count, turnSeconds)).length });
  },

  // POST /api/host/control {"action"}: pause or resume the queue, or end the current turn now.
  'POST /api/host/control': async (request, store) => {
    const action = (await readJson(request)).action;
    if (action === 'pause' || action === 'resume') {
      await store.set('paused', action === 'pause');
      return json({ paused: action === 'pause' });
    }
    if (action === 'end') {
      const turn = await current(store);
      if (!turn) return json({ error: 'nobody is on a turn' }, 404);
      await endTurn(store, turn);
      return json({ ended: turn.id });
    }
    return json({ error: 'action: pause, resume or end' }, 400);
  },
};

const tries = new Map();
/** At most ten wrong passcodes per address in ten minutes, in this instance. */
function tooManyTries(ip) {
  const now = Date.now();
  const t = tries.get(ip);
  if (!t || t.until < now) {
    tries.set(ip, { n: 1, until: now + 600_000 });
    return false;
  }
  return ++t.n > 10;
}

export async function handle(request) {
  try {
    const store = kv();
    const key = `${request.method} ${new URL(request.url).pathname}`;
    if (key === 'POST /api/host') {
      const session = signIn((await readJson(request)).passcode);
      if (session) return json({ session });
      return tooManyTries(clientIp(request) || 'local') ? json({ error: 'too many tries, wait ten minutes' }, 429) : json({ error: 'wrong passcode' }, 403);
    }
    if (fan[key]) return await fan[key](request, store);
    if (host[key]) {
      if (!isHostSession(bearer(request))) return json({ error: 'sign in first' }, 401);
      return await host[key](request, store);
    }
    return json({ error: 'not found' }, 404);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    console.error(err);
    return json({ error: 'internal error' }, 500);
  }
}

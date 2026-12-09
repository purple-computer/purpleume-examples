// GET or POST /api/catch-up: one catch-up run. Vercel Cron calls it with GET
// and "Authorization: Bearer <CRON_SECRET>" (vercel.json sets the schedule);
// an operator or another scheduler can POST with the same header.
// ?since=2026-12-01T00:00:00Z reads from a time of your choice instead of the
// saved position, for example after restoring a backup.
import { ApiError, ConnectionError } from '@purpleume/server';

import { catchUp } from '../lib/catch-up.js';
import { handleEvent } from '../lib/handle-event.js';
import { ConfigError, json, same } from '../lib/http.js';
import { purpleume } from '../lib/purpleume.js';
import { store } from '../lib/store.js';

function cronSecret() {
  const s = process.env.CRON_SECRET;
  if (!s || s.length < 16) throw new ConfigError('Set CRON_SECRET to at least 16 characters (see .env.example)');
  return s;
}

async function run(request) {
  try {
    const given = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
    if (!given || !same(given, cronSecret())) return json({ error: 'unauthorized' }, 401);
    const sinceParam = new URL(request.url).searchParams.get('since');
    const since = sinceParam ? new Date(sinceParam) : undefined;
    if (since && Number.isNaN(since.getTime())) return json({ error: 'since is an RFC 3339 time' }, 400);
    const result = await catchUp({ client: purpleume(), store: store(), handle: handleEvent, since });
    // How many events this run recovered: a number worth watching. Many
    // handled events here mean webhook deliveries are not arriving.
    console.log(JSON.stringify({ event: 'catch_up', ...result }));
    return json(result);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    if (err instanceof ApiError) {
      console.error(`catch-up failed: ${err.code}`);
      return json({ error: err.code, requestId: err.requestId }, 502);
    }
    if (err instanceof ConnectionError) return json({ error: 'purpleUMe could not be reached' }, 502);
    console.error('catch-up failed:', err);
    return json({ error: 'the handler failed; the next run tries again' }, 500);
  }
}

export const GET = run;
export const POST = run;

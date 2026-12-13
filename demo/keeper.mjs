// Watches the demo project on purpleUMe: closes every room after five minutes
// and stops the demos for the day when the day's participant minutes are used.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { review } from './lib.mjs';
import { readPool } from './pool.mjs';

const API = process.env.PURPLEUME_API_URL || 'https://api.purpleume.com';
const MAX_AGE = Number(process.env.DEMO_ROOM_SECONDS || 300) * 1000;
const DAILY = Number(process.env.DEMO_DAILY_MINUTES || 3000);
const RUN = process.env.DEMO_STATE || '/run/demo-keeper/state.json';
const SAVED = process.env.DEMO_USAGE || '/var/lib/demo-keeper/usage.json';
const PAUSE = process.env.DEMO_PAUSE || '/etc/demo/pause';
const EVERY = 10000;
const keys = [process.env.PURPLEUME_API_SECRET, ...readPool().map((s) => s.api_secret)];
const auth = (key) => ({ authorization: 'Bearer ' + key });
const day = () => new Date().toISOString().slice(0, 10);

const read = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
const write = (f, v) => { writeFileSync(f + '.new', JSON.stringify(v), { mode: 0o644 }); renameSync(f + '.new', f); };
const paused = () => { try { readFileSync(PAUSE); return true; } catch { return false; } };

async function rooms(key) {
  const out = [];
  let cursor = '';
  do {
    const r = await fetch(`${API}/v1/rooms?limit=100${cursor && '&cursor=' + encodeURIComponent(cursor)}`, { headers: auth(key), signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('rooms ' + r.status);
    const j = await r.json();
    out.push(...j.data.map((r) => ({ ...r, key })));
    cursor = j.nextCursor || '';
  } while (cursor);
  return out;
}

let usage = read(SAVED, { day: day(), minutes: 0 });
let last = Date.now();
let failures = 0;
async function tick() {
  if (usage.day !== day()) usage = { day: day(), minutes: 0 };
  const now = Date.now();
  try {
    const all = (await Promise.all(keys.map(rooms))).flat();
    const { minutes, close } = review(all, { now, maxAgeMs: MAX_AGE, elapsedMs: now - last });
    usage.minutes += minutes;
    const over = usage.minutes >= DAILY;
    const stop = over || paused();
    for (const r of stop ? all : close) {
      const d = await fetch(`${API}/v1/rooms/${encodeURIComponent(r.name)}?region=${r.region}`, { method: 'DELETE', headers: auth(r.key), signal: AbortSignal.timeout(8000) });
      console.log(JSON.stringify({ at: new Date().toISOString(), closed: r.name, ageSeconds: Math.round((now - Date.parse(r.createdAt)) / 1000), status: d.status }));
    }
    failures = 0;
    write(RUN, { at: now, closed: stop, reason: over ? 'limit' : stop ? 'maintenance' : undefined, rooms: all.length, minutes: Math.round(usage.minutes), daily: DAILY });
    write(SAVED, usage);
  } catch (e) {
    // Without an answer rooms cannot be closed. After a minute the gate sees
    // the old time stamp and starts nothing new.
    if (failures++ % 6 === 0) console.error(String(e));
  }
  last = now;
  setTimeout(tick, EVERY);
}
tick();

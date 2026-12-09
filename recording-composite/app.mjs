// The composite worker's HTTP side: room.finished webhooks queue a job for
// the room's folder, the job takes display names from GET /v1/events and
// runs compose.mjs; staff can list jobs and start one again. server.mjs
// starts it.
import { createHash, timingSafeEqual } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

import { BodyTooLargeError, isValidRoom, readRawBody, verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';

/** Compares two strings in constant time (hashing makes the lengths equal). */
export function same(given, want) {
  if (!want) return false;
  const a = createHash('sha256').update(String(given ?? '')).digest();
  const b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}

/** The folder of a room under the recordings folder, or null for a name that would leave it. */
export function roomDir(recordingsDir, room) {
  if (!isValidRoom(room) || room === '.' || room === '..') return null;
  const root = resolve(recordingsDir);
  const dir = resolve(join(root, room));
  return dir.startsWith(root + sep) ? dir : null;
}

/**
 * Display names of the people who joined one room session, from the event
 * log (kept 30 days), so the job works also when webhooks were missed.
 */
export async function namesFromEvents(client, room) {
  const names = {};
  for await (const e of client.events.listAll({ type: 'participant.joined', since: new Date(Date.now() - 2 * 86_400_000) })) {
    if (e.data.room.name !== room.name || (room.sid && e.data.room.sid !== room.sid)) continue;
    if (e.data.participant.name) names[e.data.participant.identity] = e.data.participant.name;
  }
  return names;
}

/** Runs one job at a time, in order: composing takes a whole CPU. */
export class Jobs {
  constructor({ recordingsDir, compose, names, settleMs = 10_000, log = console.log }) {
    Object.assign(this, { recordingsDir, compose, names, settleMs, log });
    this.list = [];
    this.chain = Promise.resolve();
  }

  /** Queues the room; a room already waiting is not queued twice. */
  add(room) {
    const dir = roomDir(this.recordingsDir, room.name);
    if (!dir) return null;
    const waiting = this.list.find((j) => j.room === room.name && j.state === 'queued');
    if (waiting) return waiting;
    const job = { room: room.name, sid: room.sid, state: 'queued', queuedAt: new Date().toISOString() };
    this.list.push(job);
    if (this.list.length > 200) this.list.shift();
    this.chain = this.chain.then(() => this.run(job, dir));
    return job;
  }

  async run(job, dir) {
    // The recorder leaves the room last and closes its files as it goes:
    // give it a moment before reading them.
    await new Promise((r) => setTimeout(r, this.settleMs));
    job.state = 'running';
    try {
      const names = await this.names({ name: job.room, sid: job.sid }).catch((err) => {
        this.log(`${job.room}: names not read (${err.message}), using identities`);
        return {};
      });
      await writeFile(join(dir, 'names.json'), JSON.stringify(names, null, 2));
      const result = await this.compose({ dir, out: join(dir, 'composite.mp4'), names });
      Object.assign(job, { state: 'done', file: 'composite.mp4', tiles: result.tiles, seconds: result.seconds });
      this.log(`${job.room}: composite.mp4 ready (${result.tiles} tiles, ${result.seconds.toFixed(0)} s)`);
    } catch (err) {
      Object.assign(job, { state: 'failed', error: err.message });
      this.log(`${job.room}: failed: ${err.message}`);
    }
    job.finishedAt = new Date().toISOString();
    await writeFile(join(dir, 'composite.json'), JSON.stringify(job, null, 2)).catch(() => {});
  }
}

/**
 * @param {object} c
 * @param {Jobs} c.jobs
 * @param {string} c.webhookSecret
 * @param {string} c.adminPasscode
 */
export function createHandler(c) {
  const seen = new Set();

  async function webhook(req) {
    let event;
    try {
      // The signature covers the exact bytes sent: check them before parsing.
      event = verifyWebhookRequest(await readRawBody(req), req.headers, c.webhookSecret);
    } catch (err) {
      if (err instanceof BodyTooLargeError) return [413, { error: 'too large' }];
      if (err instanceof WebhookSignatureError) return [400, { error: 'invalid signature' }];
      throw err;
    }
    if (seen.has(event.id)) return [200, { duplicate: true }];
    seen.add(event.id);
    if (seen.size > 5_000) seen.delete(seen.values().next().value);
    if (event.type !== 'room.finished') return [200, { ignored: event.type }];
    const job = c.jobs.add(event.data.room);
    return [200, job ? { queued: job.room } : { ignored: 'room name' }];
  }

  return async function handle(req, res) {
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': status === 200 && data === 'ok' ? 'text/plain' : 'application/json', 'cache-control': 'no-store' });
      res.end(typeof data === 'string' ? data : JSON.stringify(data));
    };
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (path === '/healthz') return send(200, 'ok');
      if (req.method === 'POST' && path === '/webhooks/purpleume') {
        if (!c.webhookSecret) return send(500, { error: 'Set PURPLEUME_WEBHOOK_SECRET' });
        const [status, data] = await webhook(req);
        return send(status, data);
      }
      if (!path.startsWith('/api/')) return send(404, { error: 'not found' });
      // Staff only: the jobs and a manual start.
      if ((c.adminPasscode ?? '').length < 12) return send(500, { error: 'Set ADMIN_PASSCODE (12 characters or more)' });
      if (!same((req.headers.authorization ?? '').replace(/^Bearer /, ''), c.adminPasscode)) return send(401, { error: 'wrong passcode' });
      if (req.method === 'GET' && path === '/api/jobs') return send(200, { jobs: c.jobs.list });
      if (req.method === 'POST' && path === '/api/compose') {
        let raw = '';
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 1024) return send(413, { error: 'body too large' });
        }
        let body;
        try { body = JSON.parse(raw || 'null'); } catch { return send(400, { error: 'send JSON' }); }
        const job = c.jobs.add({ name: body?.room, sid: body?.sid });
        return job ? send(200, job) : send(400, { error: 'room: not a room name' });
      }
      return send(404, { error: 'not found' });
    } catch (err) {
      console.error(err);
      send(500, { error: 'internal error' });
    }
  };
}

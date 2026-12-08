// POST /api/visitor/call {"name": "...", "page": "..."}: the widget's button.
// Puts the visitor in the queue and gives the widget its ticket.
import { randomUUID } from 'node:crypto';

import { roomOf } from '../../lib/store.js';
import { body, clean, cleanPage, clientIp, hashKey, json, limited, newKey, preflight, store, widget } from '../../lib/server.js';

export const OPTIONS = preflight;

export function POST(request) {
  return widget(request, async () => {
    const ip = clientIp(request);
    // A few calls per address, so that one script cannot fill the queue.
    const slow = ip && (await limited(`call:ip:${ip}`, 5, 600));
    if (slow) return slow;

    const input = await body(request);
    const origin = request.headers.get('origin');
    const id = randomUUID();
    const key = newKey();
    const ok = await store().create({
      id,
      keyHash: hashKey(key),
      name: clean(input.name, 40) || 'Visitor',
      page: cleanPage(input.page, origin),
      origin,
      createdAt: Date.now(),
    });
    if (!ok) return json({ error: 'every agent is busy, try again in a few minutes' }, 503);
    console.log(`visitor waiting in ${roomOf(id)} from ${origin}`);
    // The key proves to this server that later requests come from this widget.
    return json({ ticket: id, key });
  });
}

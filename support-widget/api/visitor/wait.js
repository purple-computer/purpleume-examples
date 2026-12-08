// POST /api/visitor/wait {"ticket", "key"}: the widget asks every 2 seconds
// while it waits. Once an agent answers, the answer carries the visitor's
// token. The SDK also calls it for a new token when it reconnects.
import { roomOf } from '../../lib/store.js';
import { body, json, limited, mint, preflight, store, visitorTicket, widget } from '../../lib/server.js';

export const OPTIONS = preflight;

export function POST(request) {
  return widget(request, async () => {
    const input = await body(request);
    const t = await visitorTicket(input);
    if (!t) return json({ status: 'ended' }, 404);
    const slow = await limited(`wait:${t.id}`, 60, 60);
    if (slow) return slow;

    if (t.state === 'ended') return json({ status: 'ended' });
    if (t.state === 'waiting') {
      const queue = await store().waiting();
      return json({ status: 'waiting', position: queue.findIndex((q) => q.id === t.id) + 1 });
    }
    const token = mint({ room: roomOf(t.id), identity: `visitor-${t.id}`, name: t.name, agent: false });
    return json({ status: 'accepted', token, agentName: t.agentName });
  });
}

// POST /api/visitor/end {"ticket", "key"}: the visitor left the queue or hung up.
import { body, json, preflight, visitorTicket, widget } from '../../lib/server.js';
import { endCall } from '../../lib/calls.js';

export const OPTIONS = preflight;

export function POST(request) {
  return widget(request, async () => {
    const t = await visitorTicket(await body(request));
    if (t) await endCall(t.id);
    return json({ status: 'ended' });
  });
}

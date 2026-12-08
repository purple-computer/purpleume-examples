// POST /api/agent/end {"id"}: the agent hung up. The room is closed, so the
// visitor's widget leaves the call too.
import { agentRequest, body, handle, json, store } from '../../lib/server.js';
import { endCall } from '../../lib/calls.js';

export function POST(request) {
  return handle(async () => {
    const { agent, error } = agentRequest(request);
    if (!agent) return error;
    const { id } = await body(request);
    const t = typeof id === 'string' ? await store().get(id) : null;
    if (!t || t.agent !== agent.identity) return json({ error: 'no such call' }, 404);
    await endCall(t.id);
    return json({ status: 'ended' });
  });
}

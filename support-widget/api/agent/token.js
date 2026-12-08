// POST /api/agent/token {"id"}: a new token for a call this agent answered.
// The SDK asks for it (getToken) when it reconnects.
import { roomOf } from '../../lib/store.js';
import { agentRequest, body, handle, json, mint, store } from '../../lib/server.js';

export function POST(request) {
  return handle(async () => {
    const { agent, error } = agentRequest(request);
    if (!agent) return error;
    const { id } = await body(request);
    const t = typeof id === 'string' ? await store().get(id) : null;
    if (!t || t.state !== 'accepted' || t.agent !== agent.identity) return json({ error: 'no such call' }, 404);
    return json({ token: mint({ room: roomOf(t.id), identity: agent.identity, name: agent.name, agent: true }) });
  });
}

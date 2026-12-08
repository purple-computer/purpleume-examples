// POST /api/agent/accept {"id"}: the agent answers a visitor. Only one agent
// gets each visitor; the others get 409.
import { roomOf } from '../../lib/store.js';
import { agentRequest, body, handle, json, mint, store } from '../../lib/server.js';

export function POST(request) {
  return handle(async () => {
    const { agent, error } = agentRequest(request);
    if (!agent) return error;
    const { id } = await body(request);
    if (typeof id !== 'string') return json({ error: 'id is missing' }, 400);
    const t = await store().accept(id, agent.identity, agent.name);
    if (!t) return json({ error: 'someone else answered, or the visitor left' }, 409);
    const token = mint({ room: roomOf(t.id), identity: agent.identity, name: agent.name, agent: true });
    return json({ token, visitor: { name: t.name, page: t.page, site: t.origin } });
  });
}

// GET /api/agent/queue: the visitors who are waiting, oldest first.
import { agentRequest, handle, json, store } from '../../lib/server.js';

export function GET(request) {
  return handle(async () => {
    const { agent, error } = agentRequest(request);
    if (!agent) return error;
    const now = Date.now();
    const waiting = (await store().waiting()).map((t) => ({
      id: t.id,
      name: t.name,
      page: t.page,
      site: t.origin,
      waitedSeconds: Math.max(0, Math.round((now - t.createdAt) / 1000)),
    }));
    return json({ waiting });
  });
}

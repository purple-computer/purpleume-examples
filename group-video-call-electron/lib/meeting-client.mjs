// The main process talks to your meeting server (server/). The page never
// sees the server's address or the attendee tickets, only tokens.

async function post(fetchImpl, url, body, ticket) {
  const headers = { 'content-type': 'application/json' };
  if (ticket) headers.authorization = `Bearer ${ticket}`;
  const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body ?? {}) });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(answer.error ?? `the meeting server answered ${res.status}`);
  return answer;
}

/** The meeting server's calls, with the attendee tickets kept in this process's memory. */
export function meetingClient(serverUrl, fetchImpl = fetch) {
  const tickets = new Map(); // meeting id -> ticket
  const url = (path) => new URL(path, serverUrl);
  return {
    /** A new meeting: { id, link }. */
    create: (passcode) => post(fetchImpl, url('/api/meetings'), { passcode }),
    /** Enters a name for a meeting; the server answers with a signed ticket. */
    async join(id, name) {
      const { ticket } = await post(fetchImpl, url(`/api/meetings/${encodeURIComponent(id)}/join`), { name });
      tickets.set(id, ticket);
    },
    /** A token for a meeting the person joined. */
    async token(id) {
      const ticket = tickets.get(id);
      if (!ticket) throw new Error('enter your name first');
      const { token } = await post(fetchImpl, url(`/api/meetings/${encodeURIComponent(id)}/token`), {}, ticket);
      if (typeof token !== 'string') throw new Error('the meeting server sent no token');
      return token;
    },
  };
}

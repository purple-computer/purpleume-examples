import { clean, type Visitor } from '@/lib/firm';
import { body, handle, json } from '@/lib/http';
import { cookieHeader } from '@/lib/session';

// POST /api/client { name }: stands in for your client accounts. The client
// id, made by the server, goes into a signed cookie; appointments are tied to it.
export async function POST(request: Request) {
  return handle(async () => {
    const name = clean((await body(request)).name, 60);
    if (!name) return json({ error: 'enter your name' }, 400);
    const client: Visitor = { role: 'client', id: crypto.randomUUID(), name };
    return json({ name }, 201, { 'set-cookie': cookieHeader(client) });
  });
}

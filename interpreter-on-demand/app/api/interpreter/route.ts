import { saveInterpreter } from '@/lib/calls';
import { body, handle, json } from '@/lib/http';
import { personOf, signIn } from '@/lib/interpreter-session';
import { parsePairs } from '@/lib/interpreters';
import { kv } from '@/lib/kv';

// POST /api/interpreter {"passcode", "name", "pairs"}: an interpreter signs in with their language pairs.
export async function POST(request: Request) {
  return handle(async () => {
    const b = await body(request);
    const pairs = parsePairs(b.pairs);
    if (!pairs) return json({ error: 'pick at least one language pair' }, 400);
    const result = signIn(b.passcode, b.name);
    if ('error' in result) return json({ error: result.error }, result.status);
    const who = personOf(result.cookie.split(';')[0].split('=')[1])!;
    const store = kv();
    await saveInterpreter(store, { id: who.id, name: who.name, pairs, available: false, busy: '', seen: Date.now() });
    await store.remove('interpreters', who.id);
    await store.append('interpreters', who.id);
    return json({ ok: true }, 200, { 'set-cookie': result.cookie });
  });
}

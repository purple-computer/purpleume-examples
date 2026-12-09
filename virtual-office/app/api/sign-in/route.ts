import { body, handle, json } from '@/lib/http';
import { signIn } from '@/lib/session';

// POST /api/sign-in {"passcode", "name"}: signs a person in to the office.
export async function POST(request: Request) {
  return handle(async () => {
    const b = await body(request);
    const result = signIn(b.passcode, b.name);
    if ('error' in result) return json({ error: result.error }, result.status);
    return json({ ok: true }, 200, { 'set-cookie': result.cookie });
  });
}

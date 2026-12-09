import type { Profile } from '@/lib/exchange';
import { handle, json } from '@/lib/http';
import { isLanguage } from '@/lib/languages';
import { cookieHeader, sessionOf } from '@/lib/session';

// POST /api/profile {"name", "speaks", "learns"}: the learner's profile, kept
// in the signed session cookie. The id stays the same when the profile changes.
export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => null)) as Partial<Record<'name' | 'speaks' | 'learns', unknown>> | null;
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
    if (!name || !isLanguage(body?.speaks) || !isLanguage(body?.learns)) return json({ error: 'send {"name", "speaks", "learns"} with language codes' }, 400);
    if (body.speaks === body.learns) return json({ error: 'pick a language you are learning that is not your own' }, 400);
    const id = sessionOf<Profile>(request)?.id ?? crypto.randomUUID().slice(0, 13);
    const profile: Profile = { id, name, speaks: body.speaks, learns: body.learns };
    return json({ profile }, 200, { 'set-cookie': cookieHeader(profile) });
  });
}

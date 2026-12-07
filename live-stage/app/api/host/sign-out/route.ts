import { handle, signOutHost } from '@/lib/server';

// POST /api/host/sign-out
export async function POST() {
  return handle(async () => {
    await signOutHost();
    return new Response(null, { status: 204 });
  });
}

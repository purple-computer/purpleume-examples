import { auth } from '@/auth';
import { handle, json } from '@/lib/http';
import { tokenFor } from '@/lib/purpleume';

// POST /api/rooms/<room>/token: auth() reads the Auth.js session from the
// cookie; tokenFor checks the room access and mints. The browser sends no
// identity. Asked again on every reconnect, so a session that has ended
// stops the call from coming back.
export async function POST(_request: Request, { params }: { params: Promise<{ room: string }> }) {
  return handle(async () => {
    const { room } = await params;
    const session = await auth();
    const result = tokenFor(session?.user, room);
    return result.status === 200 ? json({ token: result.token, publish: result.publish }) : json({ error: result.error }, result.status);
  });
}

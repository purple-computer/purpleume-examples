import { endSession, handle } from '@/lib/server';

// POST /api/leave: a student leaves the class. To come back they join again
// with the code, as a new student.
export async function POST() {
  return handle(async () => {
    await endSession();
    return new Response(null, { status: 204 });
  });
}

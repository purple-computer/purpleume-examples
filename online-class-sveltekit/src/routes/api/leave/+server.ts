// POST /api/leave: a student leaves the class. To come back they join again
// with the code, as a new student.
import { answer, endSession } from '#lib/server/context.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ cookies }) =>
  answer(async () => {
    await endSession(cookies);
    return null;
  });

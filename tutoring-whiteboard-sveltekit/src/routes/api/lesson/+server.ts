// POST /api/lesson {"passcode"}: the tutor opens a lesson and gets a tutor
// link and a student link (src/lib/server/lessons.ts openLesson).
import { PURPLEUME_API_SECRET, TUTOR_PASSCODE } from '$app/env/private';

import { answer } from '#lib/server/handler.ts';
import { openLesson } from '#lib/server/lessons.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) => answer(event, PURPLEUME_API_SECRET, (body, secret) => openLesson(secret, TUTOR_PASSCODE ?? '', body));

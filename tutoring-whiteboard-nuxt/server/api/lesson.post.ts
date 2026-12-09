// POST /api/lesson {"passcode"}: the tutor opens a lesson and gets a tutor
// link and a student link (server/lib/lessons.ts openLesson).
import { openLesson } from '../lib/lessons';

export default defineLessonHandler((body, secret) => openLesson(secret, tutoringSettings().tutorPasscode, body));

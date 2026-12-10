// The Vercel Function. vercel.json sends every path here, and lib/app.ts
// routes it: POST /api/teacher, /api/join, /api/token, /api/hand,
// /api/speak, /api/end and /api/leave, GET /api/me and /api/hands, and GET
// /healthz.
import { app } from '../lib/app.js';

export const GET = app;
export const POST = app;

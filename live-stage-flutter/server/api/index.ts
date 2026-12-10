// The Vercel Function. vercel.json sends every path here, and lib/app.ts
// routes it: POST /api/join, /api/me, /api/hand, /api/token,
// /api/leave-stage and /api/host/*, and GET /healthz.
import { app } from '../lib/app.js';

export const GET = app;
export const POST = app;

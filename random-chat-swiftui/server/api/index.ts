// The Vercel Function. vercel.json sends every path here, and lib/app.ts
// routes it: POST /api/visitor, /api/match, /api/token, /api/leave,
// /api/report and /api/webhooks/purpleume, and GET /healthz.
import { app } from '../lib/app.js';

export const GET = app;
export const POST = app;

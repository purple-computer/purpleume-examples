// The Vercel Function. vercel.json sends every path here, and lib/app.ts
// routes it: POST /api/sign-in, GET and POST /api/call, POST
// /api/call/accept, /api/call/end, /api/token, /api/report and
// /api/webhooks/purpleume, and GET /healthz.
import { app } from '../lib/app.js';

export const GET = app;
export const POST = app;

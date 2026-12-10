// The Vercel Function. vercel.json sends every path here, and lib/app.ts
// routes it: POST /api/sign-in and /api/token, and GET /healthz.
import { app } from '../lib/app.js';

export const GET = app;
export const POST = app;

// The Vercel Function. vercel.json sends every path here, and lib/app.ts
// routes it: POST /api/join, /api/token and /api/class/*, and GET /healthz.
import { app } from '../lib/app.js';

export const GET = app;
export const POST = app;

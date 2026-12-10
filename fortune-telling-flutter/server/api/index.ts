// The Vercel Function. vercel.json sends every path here, and lib/app.ts
// routes it (see the list at the top of lib/app.ts).
import { app } from '../lib/app.js';

export const GET = app;
export const POST = app;
export const DELETE = app;

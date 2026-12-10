// The Vercel Function. Vercel serves public/index.html (the buyer's page)
// itself; vercel.json sends every other path here, and lib/app.ts routes it.
import { app } from '../lib/app.js';

export const GET = app;
export const POST = app;

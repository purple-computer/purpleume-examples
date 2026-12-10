// The Vercel Function. Vercel serves public/index.html (the adjuster's console)
// itself; vercel.json sends every other path here, and lib/app.ts routes it.
import { app } from '../lib/app.js';

export const GET = app;
export const POST = app;

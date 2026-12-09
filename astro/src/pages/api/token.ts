// POST /api/token {"room": "...", "name": "...", "seat"?: "..."}: a connection
// token for one room. Rendered on demand (prerender = false): built to static
// HTML, it would be computed once at build time and hand everyone the same token.
import type { APIRoute } from 'astro';
import { PURPLEUME_API_SECRET, TRUST_PROXY } from 'astro:env/server';

import { issue } from '../../lib/token.ts';

export const prerender = false;

export const POST: APIRoute = async ({ request, clientAddress }) => {
  if (!PURPLEUME_API_SECRET) console.error('Set PURPLEUME_API_SECRET (see .env.example).');
  const forwarded = TRUST_PROXY ? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() : '';
  const body = await request.json().catch(() => null);
  const { status, body: answer } = issue(PURPLEUME_API_SECRET, forwarded || clientAddress, body);
  return Response.json(answer, { status, headers: { 'cache-control': 'no-store' } });
};

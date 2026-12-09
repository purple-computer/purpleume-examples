// GET /healthz: for the platform's health check. It does not touch purpleUMe.
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => new Response('ok', { headers: { 'content-type': 'text/plain' } });

// GET /healthz: for the platform's health check (render.yaml).
export function GET() {
  return new Response('ok', { headers: { 'cache-control': 'no-store' } });
}

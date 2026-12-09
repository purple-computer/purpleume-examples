// GET /healthz: for the host's health check. Reads no setting, so it answers
// even before the secrets are set.
export function GET() {
  return new Response('ok', { headers: { 'cache-control': 'no-store' } });
}

// GET /healthz: for the platform's health check. It does not touch purpleUMe.
export function loader() {
  return new Response('ok', { headers: { 'content-type': 'text/plain' } });
}

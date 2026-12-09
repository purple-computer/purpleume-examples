// GET /healthz: for the platform's health check. Reads no setting, so it
// answers even before the secrets are set.
export default defineEventHandler((event) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  return 'ok';
});

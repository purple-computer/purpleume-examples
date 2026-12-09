// GET /healthz: for the platform's health check. It does not touch the store
// or purpleUMe.
export default defineEventHandler(() => 'ok');

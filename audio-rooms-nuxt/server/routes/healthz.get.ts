// GET /healthz: for the platform's health check. It does not touch the store
// or purpleUMe, and answers without any setting.
export default defineEventHandler(() => 'ok');

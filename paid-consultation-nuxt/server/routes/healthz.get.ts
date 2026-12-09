// GET /healthz: for the platform's health check. It does not touch purpleUMe or Stripe.
export default defineEventHandler(() => 'ok');

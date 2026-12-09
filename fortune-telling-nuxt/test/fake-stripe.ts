// A stand-in for the three Stripe requests the application sends: creating a
// Checkout Session, capturing a PaymentIntent and cancelling one. It records
// them, so the tests can check what would have been charged.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export type StripeCall = { path: string; form: URLSearchParams };

export async function startFakeStripe(): Promise<{ base: string; calls: StripeCall[]; close: () => Promise<void> }> {
  const calls: StripeCall[] = [];
  let n = 0;
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0] ?? '';
      const form = new URLSearchParams(body);
      calls.push({ path, form });
      res.setHeader('content-type', 'application/json');
      if (path === '/v1/checkout/sessions') {
        const id = `cs_test_${++n}`;
        res.end(JSON.stringify({ id, object: 'checkout.session', url: `https://checkout.stripe.test/${id}`, metadata: { readingId: form.get('metadata[readingId]') } }));
        return;
      }
      const m = /^\/v1\/payment_intents\/([\w-]+)\/(capture|cancel)$/.exec(path);
      if (m) {
        res.end(JSON.stringify({ id: m[1], object: 'payment_intent', status: m[2] === 'capture' ? 'succeeded' : 'canceled', amount_received: Number(form.get('amount_to_capture') ?? 0) }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: { type: 'invalid_request_error', message: `no route ${path}` } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, calls, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

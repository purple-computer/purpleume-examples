// A local stand-in for api.stripe.com: records every request and answers the
// few endpoints this example uses. The Stripe library talks to it through
// STRIPE_API_BASE, so the real client code runs, over real HTTP.
import { createServer } from 'node:http';

export async function fakeStripe() {
  const requests = [];
  const state = { fail: null, identifiers: new Set(), subscriptions: { cus_active: 'active', cus_trial: 'trialing', cus_none: null } };
  let n = 0;
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const url = new URL(req.url, 'http://x');
    const form = Object.fromEntries(new URLSearchParams(body));
    requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), form, auth: req.headers.authorization });
    const send = (status, json) => {
      res.writeHead(status, { 'content-type': 'application/json', 'request-id': `req_${++n}` });
      res.end(JSON.stringify(json));
    };
    if (state.fail === 400) return send(400, { error: { type: 'invalid_request_error', code: 'resource_already_exists', message: 'An event with this identifier already exists.' } });
    if (state.fail === 500) return send(500, { error: { type: 'api_error', message: 'boom' } });
    const p = url.pathname;
    if (req.method === 'GET' && p === '/v1/subscriptions') {
      const status = state.subscriptions[url.searchParams.get('customer')];
      return send(200, { object: 'list', url: p, has_more: false, data: status ? [{ id: 'sub_1', object: 'subscription', status }] : [] });
    }
    // Like Stripe, a second meter event with the same identifier is refused.
    if (req.method === 'POST' && p === '/v1/billing/meter_events') {
      if (state.identifiers.has(form.identifier)) return send(400, { error: { type: 'invalid_request_error', message: `An event with identifier ${form.identifier} already exists.` } });
      state.identifiers.add(form.identifier);
    }
    if (req.method === 'POST') {
      const obj = { '/v1/billing/meter_events': 'billing.meter_event', '/v1/billing/meters': 'billing.meter', '/v1/products': 'product', '/v1/prices': 'price', '/v1/customers': 'customer', '/v1/subscriptions': 'subscription' }[p];
      const prefix = { 'billing.meter': 'mtr', product: 'prod', price: 'price', customer: 'cus', subscription: 'sub' }[obj];
      if (obj) return send(200, { object: obj, id: prefix ? `${prefix}_test${n}` : undefined, ...form });
    }
    send(404, { error: { type: 'invalid_request_error', message: `no fake for ${req.method} ${p}` } });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, state, close: () => server.close() };
}
